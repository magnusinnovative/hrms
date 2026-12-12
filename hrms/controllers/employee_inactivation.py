# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Mark employees Inactive when they have not checked in for N consecutive working days.

A working day is a day that is not a holiday in the employee's holiday list and not covered by an
approved leave. Going back from yesterday, a working day counts as *missed* when the employee has

- no Employee Checkin,
- no attendance marked Present / Work From Home / Half Day / On Leave, and
- no Attendance Request (draft or submitted) covering it.

Holidays and leave days are skipped (they neither count nor reset the streak). The first working
day that is not missed ends the streak. Enable it from HR Settings > Shift & Attendance.
"""

import frappe
from frappe import _
from frappe.utils import add_days, cint, date_diff, format_date, getdate

from hrms.utils.holiday_list import get_holiday_dates_between_range

PRESENT_STATUSES = ("Present", "Work From Home", "Half Day", "On Leave")
# how far back to look in addition to the required number of days (covers holidays / leaves)
EXTRA_LOOKBACK_DAYS = 45


def inactivate_employees_with_missed_checkins():
	"""Daily scheduler job."""
	settings = frappe.get_cached_doc("HR Settings")
	if not settings.get("auto_inactivate_employee_on_missed_checkin"):
		return

	required_days = cint(settings.get("missed_checkin_days_to_inactivate")) or 4
	employees = frappe.get_all("Employee", filters={"status": "Active"}, pluck="name")
	process_employees(employees, required_days)


def process_employees(employees: list[str], required_days: int = 4, as_on=None) -> list[str]:
	"""Inactivate the given employees that missed check-ins. Returns the inactivated employees."""
	inactivated = []
	for employee in employees:
		try:
			missed_dates = get_missed_checkin_dates(employee, required_days, as_on)
			if missed_dates:
				mark_employee_inactive(employee, missed_dates)
				inactivated.append(employee)
				frappe.db.commit()  # nosemgrep: commit per employee so one failure does not undo the rest
		except Exception:
			frappe.db.rollback()
			frappe.log_error(
				title=_("Auto inactivation failed for Employee {0}").format(employee),
				reference_doctype="Employee",
				reference_name=employee,
			)

	return inactivated


def get_missed_checkin_dates(employee: str, required_days: int = 4, as_on=None) -> list:
	"""Return the last `required_days` consecutive working days without check-in (most recent
	first), or an empty list when the employee did not miss that many in a row."""
	end_date = add_days(getdate(as_on), -1)  # the current day is not over yet
	start_date = add_days(end_date, -(required_days + EXTRA_LOOKBACK_DAYS))

	joining_date = frappe.db.get_value("Employee", employee, "date_of_joining")
	if joining_date:
		start_date = max(start_date, getdate(joining_date))
	if date_diff(end_date, start_date) + 1 < required_days:
		return []

	holidays = {
		getdate(d)
		for d in get_holiday_dates_between_range(
			employee, start_date, end_date, raise_exception_for_holiday_list=False
		)
	}
	leave_dates = _get_dates_in_ranges(
		frappe.get_all(
			"Leave Application",
			filters={
				"employee": employee,
				"docstatus": 1,
				"status": "Approved",
				"from_date": ("<=", end_date),
				"to_date": (">=", start_date),
			},
			fields=["from_date", "to_date"],
		)
	)
	requested_dates = _get_dates_in_ranges(
		frappe.get_all(
			"Attendance Request",
			filters={
				"employee": employee,
				"docstatus": ("<", 2),
				"from_date": ("<=", end_date),
				"to_date": (">=", start_date),
			},
			fields=["from_date", "to_date"],
		)
	)
	checkin_dates = {
		getdate(t)
		for t in frappe.get_all(
			"Employee Checkin",
			filters={"employee": employee, "time": ("between", [start_date, add_days(end_date, 1)])},
			pluck="time",
		)
	}
	present_dates = {
		getdate(d)
		for d in frappe.get_all(
			"Attendance",
			filters={
				"employee": employee,
				"docstatus": 1,
				"status": ("in", PRESENT_STATUSES),
				"attendance_date": ("between", [start_date, end_date]),
			},
			pluck="attendance_date",
		)
	}

	missed = []
	date = end_date
	while date >= start_date and len(missed) < required_days:
		if date in holidays or date in leave_dates:
			date = add_days(date, -1)
			continue

		if date in checkin_dates or date in present_dates or date in requested_dates:
			break

		missed.append(date)
		date = add_days(date, -1)

	return missed if len(missed) >= required_days else []


def mark_employee_inactive(employee: str, missed_dates: list) -> None:
	doc = frappe.get_doc("Employee", employee)
	doc.status = "Inactive"
	doc.flags.ignore_permissions = True
	doc.flags.ignore_mandatory = True
	doc.save()

	dates = ", ".join(format_date(d) for d in sorted(missed_dates))
	doc.add_comment(
		"Info",
		_("Status changed to Inactive automatically: no check-in for {0} consecutive working days ({1}).").format(
			len(missed_dates), dates
		),
	)


def _get_dates_in_ranges(ranges: list) -> set:
	dates = set()
	for r in ranges:
		for day in range(date_diff(r.to_date, r.from_date) + 1):
			dates.add(getdate(add_days(r.from_date, day)))
	return dates
