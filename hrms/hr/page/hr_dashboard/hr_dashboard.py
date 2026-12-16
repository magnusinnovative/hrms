# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Data for the HR Dashboard desk page (Attendance and Expenses tabs).

Attendance tab definitions:

- working day: a day that is not a holiday in the employee's holiday list, within the employee's
  employment period (joining / relieving date) and inside the selected range.
- not marked: a working day up to yesterday with no submitted attendance.
- attendance %: (Present + Work From Home + 0.5 x Half Day) / (working days - On Leave days) x 100,
  counted on days that are already over or have attendance.

Expenses tab definitions (amounts in company currency):

- claimed: total claimed on claims that are not cancelled.
- approved: sanctioned amount of submitted (approved) claims.
- reimbursed: amount already paid out on approved claims.
- outstanding: approved claims not yet fully paid (grand total - reimbursed).
- pending approval: claims waiting in a "Pending ... Approval" workflow state.
"""

from collections import defaultdict
from datetime import timedelta

import frappe
from frappe import _
from frappe.query_builder.functions import Count, Sum
from frappe.utils import add_days, add_months, date_diff, flt, get_first_day, get_last_day, getdate, today

from hrms.utils.holiday_list import get_holiday_dates_between_range

STATUSES = ("Present", "Work From Home", "Half Day", "On Leave", "Absent")
ALLOWED_ROLES = ("HR Manager", "HR User", "System Manager")
MAX_RANGE_DAYS = 366
# month-wise attendance % covers at least this many months, ending with the To Date's month
MIN_TREND_MONTHS = 6
GROUP_BY_FIELDS = ("branch", "department", "designation", "employment_type")


@frappe.whitelist()
def get_attendance_data(
	from_date: str,
	to_date: str,
	company: str | None = None,
	department: str | None = None,
	employee: str | None = None,
	branch: str | None = None,
	designation: str | None = None,
	employment_type: str | None = None,
) -> dict:
	frappe.only_for(ALLOWED_ROLES)

	from_date, to_date = getdate(from_date), getdate(to_date)
	if from_date > to_date:
		frappe.throw(_("From Date cannot be after To Date"))
	if date_diff(to_date, from_date) + 1 > MAX_RANGE_DAYS:
		frappe.throw(_("Please select a range of at most {0} days").format(MAX_RANGE_DAYS))

	employees = get_employees(
		from_date,
		to_date,
		company=company,
		department=department,
		employee=employee,
		branch=branch,
		designation=designation,
		employment_type=employment_type,
	)
	emp_map = {e.name: e for e in employees}
	yesterday = add_days(getdate(today()), -1)

	attendance = get_attendance(list(emp_map), from_date, to_date)
	att_by_emp_date = {}
	for row in attendance:
		att_by_emp_date[(row.employee, getdate(row.attendance_date))] = row

	dates = [add_days(from_date, i) for i in range(date_diff(to_date, from_date) + 1)]
	daily = {d: defaultdict(int) for d in dates}
	emp_summary = {}
	totals = defaultdict(int)

	for emp in employees:
		start = max(from_date, getdate(emp.date_of_joining)) if emp.date_of_joining else from_date
		end = min(to_date, getdate(emp.relieving_date)) if emp.relieving_date else to_date
		summary = {
			"employee": emp.name,
			"employee_name": emp.employee_name,
			"department": emp.department,
			"branch": emp.branch,
			"designation": emp.designation,
			"employment_type": emp.employment_type,
			"working_days": 0,
			"not_marked": 0,
			"late_entry": 0,
			"early_exit": 0,
			**{s: 0 for s in STATUSES},
		}
		emp_summary[emp.name] = summary
		if start > end:
			continue

		holidays = {
			getdate(d)
			for d in get_holiday_dates_between_range(
				emp.name, start, end, raise_exception_for_holiday_list=False
			)
		}

		for i in range(date_diff(end, start) + 1):
			date = add_days(start, i)
			att = att_by_emp_date.get((emp.name, date))

			if att:
				summary[att.status] += 1
				daily[date][att.status] += 1
				totals[att.status] += 1
				# a day with attendance counts as a working day, even if it falls on a holiday
				summary["working_days"] += 1
				if att.late_entry:
					summary["late_entry"] += 1
					daily[date]["late_entry"] += 1
				if att.early_exit:
					summary["early_exit"] += 1
					daily[date]["early_exit"] += 1
			elif date not in holidays and date <= yesterday:
				summary["working_days"] += 1
				summary["not_marked"] += 1
				daily[date]["Not Marked"] += 1

		summary["attendance_percent"] = get_attendance_percent(summary)

	for key in ("late_entry", "early_exit", "not_marked", "working_days"):
		totals[key] = sum(s[key] for s in emp_summary.values())

	return {
		"filters": {"from_date": str(from_date), "to_date": str(to_date)},
		"kpis": {
			"employees": len(employees),
			"attendance_percent": get_attendance_percent(totals),
			**{s: totals[s] for s in STATUSES},
			"not_marked": totals["not_marked"],
			"late_entry": totals["late_entry"],
			"early_exit": totals["early_exit"],
			"working_days": totals["working_days"],
			"pending_requests": get_pending_requests(list(emp_map), from_date, to_date),
			"days": len([d for d in dates if d <= yesterday or any(daily[d][s] for s in STATUSES)]),
		},
		"punches": get_punch_summary(list(emp_map), from_date, to_date),
		"leaves": get_leave_summary(list(emp_map), from_date, to_date),
		"monthly": get_monthly_attendance(
			from_date,
			to_date,
			company=company,
			department=department,
			employee=employee,
			branch=branch,
			designation=designation,
			employment_type=employment_type,
		),
		"today": get_today_snapshot(employees),
		"daily": {
			"labels": [str(d) for d in dates],
			"datasets": {
				key: [daily[d][key] for d in dates]
				for key in (*STATUSES, "Not Marked", "late_entry", "early_exit")
			},
		},
		"breakdowns": {
			key: get_group_summary(emp_summary.values(), key) for key in GROUP_BY_FIELDS
		},
		"employees": sorted(
			emp_summary.values(), key=lambda s: (s["attendance_percent"] is None, s["attendance_percent"] or 0)
		),
	}


def get_monthly_attendance(from_date, to_date, **filters) -> list[dict]:
	"""Average attendance % per month (same rules as the range Attendance %).

	Covers the months of the selected range, and at least the last MIN_TREND_MONTHS months up to the
	To Date so a single-month range still shows a trend. Months after today are left out.
	"""
	last_day = min(getdate(to_date), getdate(today()))
	start = min(get_first_day(from_date), get_first_day(add_months(to_date, -(MIN_TREND_MONTHS - 1))))
	if start > last_day:
		return []

	employees = get_employees(start, last_day, **filters)
	attendance = {
		(row.employee, getdate(row.attendance_date)): row
		for row in get_attendance([e.name for e in employees], start, last_day)
	}
	yesterday = add_days(getdate(today()), -1)

	months = {}
	month_start = start
	while month_start <= last_day:
		months[month_start.strftime("%Y-%m")] = {
			"month": month_start.strftime("%Y-%m"),
			"from_date": str(month_start),
			"to_date": str(min(get_last_day(month_start), last_day)),
			"employees": set(),
			"working_days": 0,
			"not_marked": 0,
			**{s: 0 for s in STATUSES},
		}
		month_start = add_months(month_start, 1)

	for emp in employees:
		emp_start = max(start, getdate(emp.date_of_joining)) if emp.date_of_joining else start
		emp_end = min(last_day, getdate(emp.relieving_date)) if emp.relieving_date else last_day
		if emp_start > emp_end:
			continue
		holidays = {
			getdate(d)
			for d in get_holiday_dates_between_range(
				emp.name, emp_start, emp_end, raise_exception_for_holiday_list=False
			)
		}
		for i in range(date_diff(emp_end, emp_start) + 1):
			date = add_days(emp_start, i)
			month = months[date.strftime("%Y-%m")]
			att = attendance.get((emp.name, date))
			if att:
				month[att.status] += 1
				month["working_days"] += 1
				month["employees"].add(emp.name)
			elif date not in holidays and date <= yesterday:
				month["working_days"] += 1
				month["not_marked"] += 1
				month["employees"].add(emp.name)

	result = []
	for month in months.values():
		month["employees"] = len(month["employees"])
		# a month without any marked attendance has no meaningful % (attendance was not tracked yet)
		month["marked"] = sum(month[s] for s in STATUSES)
		month["attendance_percent"] = get_attendance_percent(month) if month["marked"] else None
		result.append(month)
	return result


def get_attendance_percent(counts) -> float | None:
	attended = counts["Present"] + counts["Work From Home"] + 0.5 * counts["Half Day"]
	expected = counts["working_days"] - counts["On Leave"]
	if expected <= 0:
		return None
	return flt(attended / expected * 100, 1)


def get_employees(from_date, to_date, **filters) -> list:
	Employee = frappe.qb.DocType("Employee")
	query = (
		frappe.qb.from_(Employee)
		.select(
			Employee.name,
			Employee.employee_name,
			Employee.department,
			Employee.branch,
			Employee.designation,
			Employee.employment_type,
			Employee.date_of_joining,
			Employee.relieving_date,
			Employee.status,
		)
		.where(
			(Employee.status != "Left")
			& ((Employee.date_of_joining.isnull()) | (Employee.date_of_joining <= to_date))
			& ((Employee.relieving_date.isnull()) | (Employee.relieving_date >= from_date))
		)
		.orderby(Employee.employee_name)
	)
	for field in ("company", "department", "branch", "designation", "employment_type"):
		if filters.get(field):
			query = query.where(Employee[field] == filters[field])
	if filters.get("employee"):
		query = query.where(Employee.name == filters["employee"])
	return query.run(as_dict=True)


def get_attendance(employees: list, from_date, to_date) -> list:
	if not employees:
		return []
	return frappe.get_all(
		"Attendance",
		filters={
			"employee": ("in", employees),
			"docstatus": 1,
			"attendance_date": ("between", [from_date, to_date]),
		},
		fields=["employee", "attendance_date", "status", "late_entry", "early_exit"],
	)


def get_pending_requests(employees: list, from_date, to_date) -> int:
	if not employees:
		return 0
	return frappe.db.count(
		"Attendance Request",
		{
			"employee": ("in", employees),
			"docstatus": 0,
			"from_date": ("<=", to_date),
			"to_date": (">=", from_date),
		},
	)


def get_punch_summary(employees: list, from_date, to_date) -> dict:
	"""Biometric / app punches (Employee Checkin) in the range."""
	summary = {"employees_punched": 0, "total_punches": 0, "missing_punch_out": 0}
	if not employees:
		return summary
	logs = frappe.get_all(
		"Employee Checkin",
		filters={
			"employee": ("in", employees),
			"time": ("between", [getdate(from_date), add_days(getdate(to_date), 1)]),
		},
		fields=["employee", "time", "log_type"],
	)
	current_date = getdate(today())
	days = defaultdict(set)
	for log in logs:
		days[(log.employee, getdate(log.time))].add(log.log_type)
	summary["total_punches"] = len(logs)
	summary["employees_punched"] = len({log.employee for log in logs})
	# days before today with a punch in but no punch out
	summary["missing_punch_out"] = sum(
		1 for (_emp, date), types in days.items() if date < current_date and "IN" in types and "OUT" not in types
	)
	return summary


def get_leave_summary(employees: list, from_date, to_date) -> dict:
	"""Leave applications overlapping the range, by status."""
	summary = {"Open": 0, "Approved": 0, "Rejected": 0}
	if not employees:
		return summary
	rows = frappe.get_all(
		"Leave Application",
		filters={
			"employee": ("in", employees),
			"docstatus": ("<", 2),
			"from_date": ("<=", to_date),
			"to_date": (">=", from_date),
		},
		pluck="status",
	)
	for status in rows:
		if status in summary:
			summary[status] += 1
	return summary


def get_today_snapshot(employees: list) -> dict:
	date = getdate(today())
	active = [e.name for e in employees if e.status == "Active"]
	if not active:
		return {"date": str(date), "active": 0, "checked_in": 0, "on_leave": 0, "holiday": 0, "not_checked_in": 0}

	checked_in = set(
		frappe.get_all(
			"Employee Checkin",
			filters={"employee": ("in", active), "time": ("between", [date, add_days(date, 1)])},
			pluck="employee",
			distinct=True,
		)
	)
	on_leave = set(
		frappe.get_all(
			"Leave Application",
			filters={
				"employee": ("in", active),
				"docstatus": 1,
				"status": "Approved",
				"from_date": ("<=", date),
				"to_date": (">=", date),
			},
			pluck="employee",
		)
	) | set(
		frappe.get_all(
			"Attendance",
			filters={"employee": ("in", active), "docstatus": 1, "status": "On Leave", "attendance_date": date},
			pluck="employee",
		)
	)
	holiday = {
		emp
		for emp in active
		if emp not in checked_in
		and date in {getdate(d) for d in get_holiday_dates_between_range(emp, date, date, raise_exception_for_holiday_list=False)}
	}
	not_checked_in = [e for e in active if e not in checked_in and e not in on_leave and e not in holiday]

	return {
		"date": str(date),
		"active": len(active),
		"checked_in": len(checked_in),
		"on_leave": len(on_leave - checked_in),
		"holiday": len(holiday),
		"not_checked_in": len(not_checked_in),
	}


def get_group_summary(summaries, field: str) -> list:
	"""Attendance counts and % per value of `field` (branch, department, ...)."""
	empty_label = {
		"branch": _("No Branch"),
		"department": _("No Department"),
		"designation": _("No Designation"),
		"employment_type": _("No Employment Type"),
	}[field]
	groups = defaultdict(lambda: defaultdict(int))
	for s in summaries:
		group = groups[s[field] or empty_label]
		group["employees"] += 1
		for key in (*STATUSES, "working_days", "not_marked", "late_entry", "early_exit"):
			group[key] += s[key]

	result = []
	for name, counts in groups.items():
		result.append(
			{
				"name": name,
				"employees": counts["employees"],
				"working_days": counts["working_days"],
				**{key: counts[key] for key in STATUSES},
				"not_marked": counts["not_marked"],
				"late_entry": counts["late_entry"],
				"early_exit": counts["early_exit"],
				"attendance_percent": get_attendance_percent(counts),
			}
		)
	return sorted(result, key=lambda d: (d["attendance_percent"] is None, -(d["attendance_percent"] or 0)))


# ---------------------------------------------------------------------------------------------
# Expenses
# ---------------------------------------------------------------------------------------------

EXPENSE_STAGES = ("Draft", "Pending Approval", "Approved", "Payment Completed", "Rejected")


@frappe.whitelist()
def get_expense_data(
	from_date: str,
	to_date: str,
	company: str | None = None,
	department: str | None = None,
	employee: str | None = None,
	branch: str | None = None,
	designation: str | None = None,
	employment_type: str | None = None,
) -> dict:
	frappe.only_for(ALLOWED_ROLES)

	from_date, to_date = getdate(from_date), getdate(to_date)
	if from_date > to_date:
		frappe.throw(_("From Date cannot be after To Date"))
	if date_diff(to_date, from_date) + 1 > MAX_RANGE_DAYS:
		frappe.throw(_("Please select a range of at most {0} days").format(MAX_RANGE_DAYS))

	employees = get_employees(
		from_date,
		to_date,
		company=company,
		department=department,
		employee=employee,
		branch=branch,
		designation=designation,
		employment_type=employment_type,
	)
	emp_map = {e.name: e for e in employees}
	currency = frappe.get_cached_value("Company", company, "default_currency") if company else None
	currency = currency or frappe.defaults.get_global_default("currency")

	claims = get_claims(list(emp_map), from_date, to_date)
	advances = get_advances(list(emp_map), from_date, to_date)

	per_employee = {}

	def emp_row(name):
		if name not in per_employee:
			emp = emp_map[name]
			per_employee[name] = {
				"employee": name,
				"employee_name": emp.employee_name,
				"department": emp.department,
				"branch": emp.branch,
				"designation": emp.designation,
				"employment_type": emp.employment_type,
				"claims": 0,
				"claimed": 0.0,
				"approved": 0.0,
				"reimbursed": 0.0,
				"outstanding": 0.0,
				"pending_amount": 0.0,
				"rejected_amount": 0.0,
				"advance_outstanding": 0.0,
			}
		return per_employee[name]

	stages = {stage: {"count": 0, "amount": 0.0} for stage in EXPENSE_STAGES}
	use_months = date_diff(to_date, from_date) > 62
	bucket = (lambda d: getdate(d).strftime("%Y-%m")) if use_months else (lambda d: str(getdate(d)))
	trend = defaultdict(lambda: {"claimed": 0.0, "approved": 0.0})

	for claim in claims:
		row = emp_row(claim.employee)
		stage = get_claim_stage(claim)
		claimed = flt(claim.base_total_claimed_amount)
		row["claims"] += 1
		row["claimed"] += claimed
		stages[stage]["count"] += 1
		stages[stage]["amount"] += claimed
		trend[bucket(claim.posting_date)]["claimed"] += claimed

		if stage == "Pending Approval":
			row["pending_amount"] += claimed
		elif stage == "Rejected":
			row["rejected_amount"] += claimed

		if claim.docstatus == 1:
			approved = flt(claim.base_total_sanctioned_amount)
			reimbursed = flt(claim.total_amount_reimbursed) * (flt(claim.exchange_rate) or 1)
			row["approved"] += approved
			row["reimbursed"] += reimbursed
			row["outstanding"] += max(flt(claim.base_grand_total) - reimbursed, 0)
			trend[bucket(claim.posting_date)]["approved"] += approved

	advance_totals = defaultdict(float)
	advance_stages = {stage: 0 for stage in EXPENSE_STAGES}
	for adv in advances:
		advance_stages[get_claim_stage(adv)] += 1
		advance_totals["count"] += 1
		advance_totals["requested"] += flt(adv.advance_amount)
		if adv.docstatus == 1:
			paid = flt(adv.paid_amount)
			outstanding = max(paid - flt(adv.claimed_amount) - flt(adv.return_amount), 0)
			advance_totals["paid"] += paid
			advance_totals["claimed"] += flt(adv.claimed_amount)
			advance_totals["returned"] += flt(adv.return_amount)
			advance_totals["outstanding"] += outstanding
			emp_row(adv.employee)["advance_outstanding"] += outstanding

	rows = list(per_employee.values())
	totals = {
		key: sum(r[key] for r in rows)
		for key in ("claims", "claimed", "approved", "reimbursed", "outstanding", "pending_amount", "rejected_amount")
	}

	labels = get_trend_labels(from_date, to_date, use_months)
	return {
		"currency": currency,
		"filters": {"from_date": str(from_date), "to_date": str(to_date)},
		"kpis": {
			**totals,
			"employees_with_claims": sum(1 for r in rows if r["claims"]),
			"average_claim": (totals["claimed"] / totals["claims"]) if totals["claims"] else 0,
			"pending_count": stages["Pending Approval"]["count"],
			"rejected_count": stages["Rejected"]["count"],
		},
		"stages": [{"stage": stage, **stages[stage]} for stage in EXPENSE_STAGES],
		"advances": {**advance_totals, "stages": advance_stages},
		"trend": {
			"monthly": use_months,
			"labels": labels,
			"claimed": [trend[label]["claimed"] for label in labels],
			"approved": [trend[label]["approved"] for label in labels],
		},
		"by_type": get_claims_by_type([c.name for c in claims]),
		"breakdowns": {key: get_expense_group_summary(rows, key) for key in GROUP_BY_FIELDS},
		"employees": sorted(rows, key=lambda r: -r["claimed"]),
	}


def get_claims(employees: list, from_date, to_date) -> list:
	if not employees:
		return []
	return frappe.get_all(
		"Expense Claim",
		filters={
			"employee": ("in", employees),
			"docstatus": ("<", 2),
			"posting_date": ("between", [from_date, to_date]),
		},
		fields=[
			"name",
			"employee",
			"posting_date",
			"docstatus",
			"status",
			"approval_status",
			"workflow_state",
			"base_total_claimed_amount",
			"base_total_sanctioned_amount",
			"base_grand_total",
			"total_amount_reimbursed",
			"exchange_rate",
		],
	)


def get_advances(employees: list, from_date, to_date) -> list:
	if not employees:
		return []
	return frappe.get_all(
		"Employee Advance",
		filters={
			"employee": ("in", employees),
			"docstatus": ("<", 2),
			"posting_date": ("between", [from_date, to_date]),
		},
		fields=[
			"employee",
			"docstatus",
			"status",
			"workflow_state",
			"advance_amount",
			"paid_amount",
			"claimed_amount",
			"return_amount",
		],
	)


def get_claim_stage(doc) -> str:
	"""Map workflow state / approval status / status to one of EXPENSE_STAGES."""
	state = doc.get("workflow_state") or doc.get("approval_status") or ""
	if state.startswith("Pending"):
		return "Pending Approval"
	if state == "Rejected" or doc.get("status") == "Rejected":
		return "Rejected"
	if state == "Payment Completed" or (doc.docstatus == 1 and doc.get("status") in ("Paid", "Claimed")):
		return "Payment Completed"
	if doc.docstatus == 1:
		return "Approved"
	return "Draft"


def get_trend_labels(from_date, to_date, monthly: bool) -> list:
	if not monthly:
		return [str(add_days(from_date, i)) for i in range(date_diff(to_date, from_date) + 1)]
	labels, date = [], getdate(from_date).replace(day=1)
	while date <= to_date:
		labels.append(date.strftime("%Y-%m"))
		date = (date.replace(day=28) + timedelta(days=4)).replace(day=1)
	return labels


def get_claims_by_type(claim_names: list) -> list:
	if not claim_names:
		return []
	Detail = frappe.qb.DocType("Expense Claim Detail")
	rows = (
		frappe.qb.from_(Detail)
		.select(
			Detail.expense_type,
			Count(Detail.name).as_("items"),
			Sum(Detail.base_amount).as_("claimed"),
			Sum(Detail.base_sanctioned_amount).as_("sanctioned"),
		)
		.where(Detail.parent.isin(claim_names) & (Detail.parenttype == "Expense Claim"))
		.groupby(Detail.expense_type)
	).run(as_dict=True)
	return sorted(
		[{**r, "expense_type": r.expense_type or _("Not Set")} for r in rows], key=lambda r: -flt(r["claimed"])
	)


def get_expense_group_summary(rows, field: str) -> list:
	empty_label = {
		"branch": _("No Branch"),
		"department": _("No Department"),
		"designation": _("No Designation"),
		"employment_type": _("No Employment Type"),
	}[field]
	keys = ("claims", "claimed", "approved", "reimbursed", "outstanding", "pending_amount", "rejected_amount")
	groups = defaultdict(lambda: defaultdict(float))
	for r in rows:
		group = groups[r[field] or empty_label]
		group["employees"] += 1
		for key in keys:
			group[key] += r[key]
	return sorted(
		[{"name": name, **counts} for name, counts in groups.items()], key=lambda g: -g["claimed"]
	)
