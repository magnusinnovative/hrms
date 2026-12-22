"""Correct old Attendance records from Employee Checkins.

The rules match the mobile attendance calendar and the Employee Checkin Report:

- punched in and out, attendance Absent or not marked  -> Present
- no full punch (none, or only one of in / out), attendance Present -> Absent
- no attendance at all on a past working day           -> Absent

Never touched: On Leave, Half Day, Work From Home, attendance made from an Attendance Request,
holidays, today and future dates, inactive employees, days before joining / after relieving, and
employees with no checkins at all in the period (they are not on punch based attendance).

A wrong submitted record is cancelled and amended (the history stays on the amended record).

Dry run first (changes nothing, prints what it would do):
	bench --site <site> execute hrms.hr.attendance_correction.correct_attendance \
		--kwargs "{'from_date': '2026-11-01', 'to_date': '2026-12-21'}"

Then apply:
	bench --site <site> execute hrms.hr.attendance_correction.correct_attendance \
		--kwargs "{'from_date': '2026-11-01', 'to_date': '2026-12-21', 'commit': 1}"

Optional kwargs: employee (one employee), company, mark_present (0 to skip Absent -> Present),
mark_absent (0 to skip Present -> Absent), mark_unmarked (0 to skip creating Absent for unmarked days).
"""

import frappe
from frappe.utils import add_days, cint, date_diff, get_datetime, getdate, time_diff_in_hours

from hrms.hr.report.employee_checkin_report.employee_checkin_report import get_punch_times
from hrms.hr.utils import get_holiday_dates_for_employee

KEEP_STATUSES = ("On Leave", "Half Day", "Work From Home")


def correct_attendance(
	from_date,
	to_date,
	employee=None,
	company=None,
	commit=0,
	mark_present=1,
	mark_absent=1,
	mark_unmarked=1,
):
	from_date, to_date = getdate(from_date), getdate(to_date)
	# today is still running (the employee may punch out later): only correct finished days
	to_date = min(to_date, add_days(getdate(), -1))
	if date_diff(to_date, from_date) < 0:
		print("Nothing to do: the period has no finished days.")
		return

	commit = cint(commit)
	options = {
		"present": cint(mark_present),
		"absent": cint(mark_absent),
		"unmarked": cint(mark_unmarked),
	}

	filters = {"status": "Active"}
	if employee:
		filters["name"] = employee
	if company:
		filters["company"] = company
	employees = frappe.get_all(
		"Employee",
		filters=filters,
		fields=["name", "employee_name", "company", "date_of_joining", "relieving_date"],
		order_by="name",
	)

	summary = {"present": 0, "absent": 0, "unmarked": 0, "duplicate_cancelled": 0, "failed": 0}
	print(f"{'APPLYING' if commit else 'DRY RUN'}: {from_date} to {to_date}, {len(employees)} active employee(s)")

	for emp in employees:
		try:
			changes = correct_employee(emp, from_date, to_date, options, commit)
		except Exception:
			frappe.db.rollback()
			summary["failed"] += 1
			print(f"  FAILED {emp.name}: {frappe.get_traceback().splitlines()[-1]}")
			continue

		for change in changes:
			summary[change["kind"]] += 1
			print(f"  {emp.name} {emp.employee_name or ''} {change['date']}: {change['text']}")

		if commit:
			frappe.db.commit()
		else:
			frappe.db.rollback()

	print(
		"\nSummary: {present} Absent/unmarked -> Present, {absent} Present -> Absent, "
		"{unmarked} unmarked -> Absent, {duplicate_cancelled} duplicate Absent cancelled, "
		"{failed} employee(s) failed".format(**summary)
	)
	if not commit:
		print("Dry run: nothing was saved. Run again with commit=1 to apply.")
	return summary


def correct_employee(emp, from_date, to_date, options, commit):
	start = max(from_date, getdate(emp.date_of_joining)) if emp.date_of_joining else from_date
	end = min(to_date, getdate(emp.relieving_date)) if emp.relieving_date else to_date
	if date_diff(end, start) < 0:
		return []

	logs_by_day = get_logs_by_day(emp.name, start, end)
	if not logs_by_day:
		# no punches at all: this employee is not on punch based attendance, leave them alone
		return []

	holidays = {getdate(d) for d in get_holiday_dates_for_employee(emp.name, start, end)}
	attendance_by_day = get_attendance_by_day(emp.name, start, end)
	leave_days = get_approved_leave_days(emp.name, start, end)

	changes = []
	day = start
	while date_diff(end, day) >= 0:
		logs = logs_by_day.get(day, [])
		punch_in, punch_out = get_punch_times(logs)
		punched = bool(punch_in and punch_out)
		records = attendance_by_day.get(day, [])
		statuses = {r.status for r in records}

		if statuses & set(KEEP_STATUSES) or any(r.attendance_request for r in records):
			pass

		elif punched:
			if options["present"] and "Present" not in statuses:
				changes += make_present(emp, day, records, logs, punch_in, punch_out)

		elif day not in holidays and day not in leave_days:
			if records and options["absent"] and statuses == {"Present"}:
				for record in records:
					amend(record, "Absent", in_time=None, out_time=None, working_hours=0)
				changes.append({"kind": "absent", "date": day, "text": f"Present -> Absent ({describe(logs)})"})
			elif not records and options["unmarked"]:
				create_attendance(emp, day, "Absent")
				changes.append({"kind": "unmarked", "date": day, "text": f"not marked -> Absent ({describe(logs)})"})

		day = add_days(day, 1)

	return changes


def make_present(emp, day, records, logs, punch_in, punch_out):
	hours = round(time_diff_in_hours(punch_out, punch_in), 2)
	values = {"in_time": punch_in, "out_time": punch_out, "working_hours": hours}
	text = f"{punch_in.strftime('%I:%M %p')} - {punch_out.strftime('%I:%M %p')}"

	if not records:
		name = create_attendance(emp, day, "Present", shift=next((l.shift for l in logs if l.shift), None), **values)
		link_checkins(logs, name)
		return [{"kind": "present", "date": day, "text": f"not marked -> Present ({text})"}]

	# every record of the day is Absent (one per shift): make the first Present, cancel the others
	first, *others = records
	name = amend(first, "Present", **values)
	link_checkins(logs, name)
	changes = [{"kind": "present", "date": day, "text": f"Absent -> Present ({text}) [{first.name} -> {name}]"}]
	for record in others:
		doc = frappe.get_doc("Attendance", record.name)
		doc.flags.ignore_permissions = True
		doc.cancel()
		changes.append({"kind": "duplicate_cancelled", "date": day, "text": f"duplicate Absent {record.name} cancelled"})
	return changes


def amend(record, status, **values):
	old = frappe.get_doc("Attendance", record.name)
	old.flags.ignore_permissions = True
	old.cancel()

	new = frappe.copy_doc(old)
	new.amended_from = old.name
	new.status = status
	new.update(values)
	if status != "Half Day":
		new.half_day_status = None
		new.modify_half_day_status = 0
	new.flags.ignore_permissions = True
	new.insert()
	new.submit()
	return new.name


def create_attendance(emp, day, status, shift=None, **values):
	doc = frappe.get_doc(
		{
			"doctype": "Attendance",
			"employee": emp.name,
			"attendance_date": day,
			"status": status,
			"company": emp.company,
			"shift": shift,
			**values,
		}
	)
	doc.flags.ignore_permissions = True
	doc.insert()
	doc.submit()
	return doc.name


def link_checkins(logs, attendance):
	names = [log.name for log in logs if not log.attendance]
	if names:
		frappe.db.set_value("Employee Checkin", {"name": ["in", names]}, "attendance", attendance)


def describe(logs):
	if not logs:
		return "no punches"
	punch_in, punch_out = get_punch_times(logs)
	if punch_in and not punch_out:
		return f"punch in only {punch_in.strftime('%I:%M %p')}"
	if punch_out and not punch_in:
		return f"punch out only {punch_out.strftime('%I:%M %p')}"
	return f"{len(logs)} punch(es), no valid in/out pair"


def get_logs_by_day(employee, start, end):
	logs = frappe.get_all(
		"Employee Checkin",
		filters={
			"employee": employee,
			"time": ["between", [get_datetime(start), get_datetime(f"{end} 23:59:59.999999")]],
		},
		fields=["name", "time", "log_type", "shift", "attendance"],
		order_by="time asc",
	)
	by_day = {}
	for log in logs:
		by_day.setdefault(getdate(log.time), []).append(log)
	return by_day


def get_attendance_by_day(employee, start, end):
	records = frappe.get_all(
		"Attendance",
		filters={"employee": employee, "attendance_date": ["between", [start, end]], "docstatus": 1},
		fields=["name", "attendance_date", "status", "attendance_request"],
		order_by="creation asc",
	)
	by_day = {}
	for r in records:
		by_day.setdefault(getdate(r.attendance_date), []).append(r)
	return by_day


def get_approved_leave_days(employee, start, end):
	leaves = frappe.get_all(
		"Leave Application",
		filters={
			"employee": employee,
			"docstatus": 1,
			"status": "Approved",
			"from_date": ["<=", end],
			"to_date": [">=", start],
		},
		fields=["from_date", "to_date"],
	)
	days = set()
	for leave in leaves:
		day = max(getdate(leave.from_date), start)
		while date_diff(min(getdate(leave.to_date), end), day) >= 0:
			days.add(day)
			day = add_days(day, 1)
	return days
