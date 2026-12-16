# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Employee-wise daily punch in / punch out report built from Employee Checkins.

One row per employee per day: first punch in, last punch out, hours between them and a day status.
Marked attendance (leave, half day, work from home) and holidays are taken into account.
"""

from collections import defaultdict

import frappe
from frappe import _
from frappe.utils import add_days, date_diff, get_datetime, getdate, today

MAX_DAYS = 93
HR_ROLES = ("HR Manager", "HR User", "System Manager")
# marked attendance that decides the day's status even when the employee punched
ATTENDANCE_OVERRIDES = ("On Leave", "Half Day", "Work From Home")
STATUSES = (
	"Present",
	"Absent",
	"Missing Punch Out",
	"Missing Punch In",
	"Checked In",
	"Not Punched",
	"Half Day",
	"On Leave",
	"Work From Home",
	"Holiday",
	"Weekly Off",
)


def execute(filters=None):
	filters = frappe._dict(filters or {})
	validate_filters(filters)
	data = get_data(filters)
	return get_columns(), data, None, None, get_report_summary(data)


def validate_filters(filters):
	if not (filters.from_date and filters.to_date):
		frappe.throw(_("From Date and To Date are mandatory"))
	if getdate(filters.from_date) > getdate(filters.to_date):
		frappe.throw(_("From Date cannot be after To Date"))
	if date_diff(filters.to_date, filters.from_date) >= MAX_DAYS:
		frappe.throw(_("Please select a period of at most {0} days").format(MAX_DAYS))


def get_columns():
	return [
		{"label": _("Date"), "fieldname": "date", "fieldtype": "Date", "width": 115},
		{"label": _("Day"), "fieldname": "day", "fieldtype": "Data", "width": 60},
		{"label": _("Employee"), "fieldname": "employee", "fieldtype": "Link", "options": "Employee", "width": 135},
		{"label": _("Employee Name"), "fieldname": "employee_name", "fieldtype": "Data", "width": 160},
		{"label": _("Department"), "fieldname": "department", "fieldtype": "Link", "options": "Department", "width": 130},
		{"label": _("Punch In"), "fieldname": "punch_in", "fieldtype": "Data", "width": 95},
		{"label": _("Punch Out"), "fieldname": "punch_out", "fieldtype": "Data", "width": 95},
		{"label": _("Working Hours"), "fieldname": "working_hours", "fieldtype": "Data", "width": 115},
		{"label": _("Punches"), "fieldname": "punches", "fieldtype": "Int", "width": 85},
		{"label": _("Status"), "fieldname": "status", "fieldtype": "Data", "width": 170},
		{"label": _("Remarks"), "fieldname": "remarks", "fieldtype": "Data", "width": 170},
	]


def get_data(filters) -> list[dict]:
	employees = get_employees(filters)
	if not employees:
		return []

	end = min(getdate(filters.to_date), getdate(today()))
	start = getdate(filters.from_date)
	if start > end:
		return []

	names = [e.name for e in employees]
	checkins = get_checkins(names, start, end)
	attendance = get_attendance(names, start, end)
	holidays = get_holidays(employees, start, end)
	current_date = getdate(today())

	data = []
	for emp in employees:
		date = start
		while date <= end:
			if (emp.date_of_joining and date < getdate(emp.date_of_joining)) or (
				emp.relieving_date and date > getdate(emp.relieving_date)
			):
				date = add_days(date, 1)
				continue
			row = make_row(
				emp,
				date,
				checkins.get((emp.name, date), []),
				attendance.get((emp.name, date)),
				holidays.get(emp.name, {}).get(date),
				date == current_date,
			)
			if not filters.status or row["status"] == filters.status:
				data.append(row)
			date = add_days(date, 1)
	return data


def get_employees(filters) -> list:
	conditions = {"company": filters.company} if filters.company else {}
	for fieldname in ("department", "branch"):
		if filters.get(fieldname):
			conditions[fieldname] = filters.get(fieldname)
	if filters.employee:
		conditions["name"] = filters.employee

	# employees see only their own punches
	if not set(frappe.get_roles()).intersection(HR_ROLES):
		own = frappe.db.get_value("Employee", {"user_id": frappe.session.user}, "name")
		if not own or (filters.employee and filters.employee != own):
			return []
		conditions["name"] = own

	return frappe.get_all(
		"Employee",
		filters=conditions,
		or_filters={"status": "Active", "relieving_date": [">=", filters.from_date]},
		fields=[
			"name",
			"employee_name",
			"department",
			"company",
			"holiday_list",
			"date_of_joining",
			"relieving_date",
		],
		order_by="employee_name asc, name asc",
	)


def get_checkins(employees: list[str], start, end) -> dict:
	logs = frappe.get_all(
		"Employee Checkin",
		filters={
			"employee": ["in", employees],
			"time": ["between", [get_datetime(start), get_datetime(f"{end} 23:59:59.999999")]],
		},
		fields=["employee", "time", "log_type"],
		order_by="time asc",
	)
	by_day = defaultdict(list)
	for log in logs:
		by_day[(log.employee, getdate(log.time))].append(log)
	return by_day


def get_attendance(employees: list[str], start, end) -> dict:
	records = frappe.get_all(
		"Attendance",
		filters={"employee": ["in", employees], "attendance_date": ["between", [start, end]], "docstatus": 1},
		fields=["employee", "attendance_date", "status", "leave_type"],
	)
	return {(r.employee, getdate(r.attendance_date)): r for r in records}


def get_holidays(employees: list, start, end) -> dict:
	"""{employee: {date: holiday}} using the employee's holiday list, else the company's."""
	company_lists = {}
	list_holidays = {}
	result = {}
	for emp in employees:
		holiday_list = emp.holiday_list
		if not holiday_list:
			if emp.company not in company_lists:
				company_lists[emp.company] = frappe.get_cached_value("Company", emp.company, "default_holiday_list")
			holiday_list = company_lists[emp.company]
		if not holiday_list:
			continue
		if holiday_list not in list_holidays:
			list_holidays[holiday_list] = {
				getdate(h.holiday_date): h
				for h in frappe.get_all(
					"Holiday",
					filters={"parent": holiday_list, "holiday_date": ["between", [start, end]]},
					fields=["holiday_date", "description", "weekly_off"],
				)
			}
		result[emp.name] = list_holidays[holiday_list]
	return result


def make_row(emp, date, logs, attendance, holiday, is_today) -> dict:
	punch_in, punch_out = get_punch_times(logs)
	row = {
		"date": date,
		"day": _(date.strftime("%a")),
		"employee": emp.name,
		"employee_name": emp.employee_name,
		"department": emp.department,
		"punch_in": punch_in.strftime("%I:%M %p") if punch_in else None,
		"punch_out": punch_out.strftime("%I:%M %p") if punch_out else None,
		"working_hours": format_duration(punch_in, punch_out),
		"punches": len(logs),
		"remarks": None,
	}

	if attendance and attendance.status in ATTENDANCE_OVERRIDES:
		row["status"] = attendance.status
		row["remarks"] = attendance.leave_type
	elif punch_in and punch_out:
		row["status"] = "Present"
	elif punch_in:
		row["status"] = "Checked In" if is_today else "Missing Punch Out"
	elif punch_out:
		row["status"] = "Missing Punch In"
	elif holiday:
		row["status"] = "Weekly Off" if holiday.weekly_off else "Holiday"
		row["remarks"] = frappe.utils.strip_html(holiday.description or "")
	elif attendance and attendance.status == "Present":
		row["status"] = "Present"
		row["remarks"] = _("Attendance marked without punches")
	elif is_today:
		row["status"] = "Not Punched"
	else:
		row["status"] = "Absent"

	if holiday and logs and not row["remarks"]:
		row["remarks"] = _("Worked on {0}").format(_("Weekly Off") if holiday.weekly_off else _("Holiday"))
	return row


def get_punch_times(logs: list):
	"""First punch in and last punch out of the day.

	Logs without a log type count as punch in (first) and punch out (last, when there are two or more).
	"""
	if not logs:
		return None, None
	ins = [log.time for log in logs if log.log_type == "IN"]
	outs = [log.time for log in logs if log.log_type == "OUT"]
	untyped = [log.time for log in logs if not log.log_type]
	if untyped:
		ins.append(untyped[0])
		if len(untyped) > 1:
			outs.append(untyped[-1])
	punch_in = min(ins) if ins else None
	punch_out = max(outs) if outs else None
	if punch_in and punch_out and punch_out <= punch_in:
		# out logged before the first in: keep the in, the out belongs to an earlier shift
		punch_out = None
	return punch_in, punch_out


def format_duration(start, end) -> str | None:
	if not (start and end):
		return None
	minutes = int((end - start).total_seconds() // 60)
	return f"{minutes // 60:02d}h {minutes % 60:02d}m"


def get_report_summary(data: list[dict]) -> list[dict]:
	if not data:
		return []
	count = defaultdict(int)
	for row in data:
		count[row["status"]] += 1
	return [
		{"value": count["Present"] + count["Work From Home"], "label": _("Present"), "indicator": "Green", "datatype": "Int"},
		{"value": count["Absent"], "label": _("Absent"), "indicator": "Red", "datatype": "Int"},
		{
			"value": count["Missing Punch Out"] + count["Missing Punch In"],
			"label": _("Missing Punch"),
			"indicator": "Orange",
			"datatype": "Int",
		},
		{"value": count["Half Day"], "label": _("Half Day"), "indicator": "Orange", "datatype": "Int"},
		{"value": count["On Leave"], "label": _("On Leave"), "indicator": "Blue", "datatype": "Int"},
		{
			"value": count["Holiday"] + count["Weekly Off"],
			"label": _("Holidays / Weekly Off"),
			"indicator": "Gray",
			"datatype": "Int",
		},
	]
