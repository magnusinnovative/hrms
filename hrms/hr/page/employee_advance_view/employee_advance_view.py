# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Backend for the Employee Advance page (request, view and approve advances).

Mirrors the Expense Claim page and reuses its employee, timeline and approval helpers.
"""

import frappe
from frappe import _
from frappe.model.workflow import apply_workflow, get_transitions, get_workflow_name
from frappe.utils import cint, flt, get_fullname, today

import erpnext

from hrms.hr.page.expense_claim_view.expense_claim_view import (
	CHOOSE_EMPLOYEE_ROLES,
	FULL_FORM_ROLES,
	get_approval_levels,
	get_employee_details,
	get_timeline,
	link_attachments,
)

DOCTYPE = "Employee Advance"
# approver levels, in order; fields that do not exist on the site are skipped
LEVEL_FIELDS = (
	"custom_advance_approver",
	"custom_advance_approver_l2",
	"custom_advance_approver_l3",
	"custom_advance_approver_l4",
)
APPROVER_FIELDS = (*LEVEL_FIELDS, "custom_accountant")


def get_level_fields() -> tuple:
	meta = frappe.get_meta(DOCTYPE)
	return tuple(f for f in LEVEL_FIELDS if meta.has_field(f))


@frappe.whitelist()
def get_advance_context(name: str | None = None, employee: str | None = None) -> dict:
	roles = set(frappe.get_roles())
	can_choose_employee = bool(roles.intersection(CHOOSE_EMPLOYEE_ROLES))
	context = {
		"can_choose_employee": can_choose_employee,
		"can_open_full_form": bool(roles.intersection(FULL_FORM_ROLES)),
	}

	if name:
		doc = frappe.get_doc(DOCTYPE, name)
		doc.check_permission("read")
		context.update(get_advance_details(doc))
		employee = doc.employee
	else:
		frappe.has_permission(DOCTYPE, "create", throw=True)
		context["can_edit"] = True
		if not (employee and can_choose_employee):
			employee = frappe.db.get_value("Employee", {"user_id": frappe.session.user, "status": "Active"})

	if employee:
		context["employee"] = get_employee_details(employee)
		if not name:
			context["employee"]["currency"] = get_advance_currency(employee, context["employee"].company)
			context["approval_levels"] = get_approval_levels(
				get_employee_approvers(employee), "Draft", get_level_fields()
			)
		context["can_change_photo"] = context["employee"].get("user_id") == frappe.session.user or bool(
			frappe.has_permission("Employee", "write", employee)
		)
	return context


def get_employee_approvers(employee: str) -> frappe._dict:
	"""Approvers a new advance gets from the employee (the advance fetches the same fields)."""
	meta = frappe.get_meta("Employee")
	fields = [f for f in APPROVER_FIELDS if meta.has_field(f)]
	if not fields:
		return frappe._dict()
	return frappe._dict(frappe.db.get_value("Employee", employee, fields, as_dict=True) or {})


def get_advance_currency(employee: str, company: str) -> str:
	return frappe.db.get_value("Employee", employee, "salary_currency") or erpnext.get_company_currency(
		company
	)


def get_advance_details(doc) -> dict:
	transitions = []
	if get_workflow_name(DOCTYPE) and doc.docstatus < 2:
		transitions = [t.action for t in get_transitions(doc)]

	state = doc.get("workflow_state") or ("Draft" if doc.docstatus == 0 else doc.status)
	editable = doc.docstatus == 0 and state == "Draft" and bool(doc.has_permission("write"))

	advance = doc.as_dict(convert_dates_to_str=True)
	advance["state"] = state
	advance["owner_name"] = get_fullname(doc.owner)
	return {
		"advance": advance,
		"can_edit": editable,
		"transitions": [] if editable else transitions,
		"attachments": get_attachments(doc.name),
		"claims": get_linked_claims(doc.name),
		"timeline": get_timeline(doc),
		"approval_levels": get_approval_levels(doc, state, get_level_fields()),
	}


def get_attachments(name: str) -> list[dict]:
	return frappe.get_all(
		"File",
		filters={"attached_to_doctype": DOCTYPE, "attached_to_name": name},
		fields=["name", "file_name", "file_url", "file_size"],
		order_by="creation asc",
	)


def get_linked_claims(name: str) -> list[dict]:
	"""Expense claims that settle this advance."""
	claim = frappe.qb.DocType("Expense Claim")
	row = frappe.qb.DocType("Expense Claim Advance")
	return (
		frappe.qb.from_(row)
		.join(claim)
		.on(claim.name == row.parent)
		.select(
			claim.name,
			claim.posting_date,
			claim.workflow_state,
			claim.status,
			claim.docstatus,
			row.allocated_amount,
		)
		.where((row.employee_advance == name) & (row.parenttype == "Expense Claim") & (claim.docstatus < 2))
		.orderby(claim.posting_date)
		.run(as_dict=True)
	)


@frappe.whitelist()
def save_advance(data: str | dict, submit: int = 0) -> str:
	data = frappe._dict(frappe.parse_json(data))

	if data.get("name"):
		doc = frappe.get_doc(DOCTYPE, data.name)
		state = doc.get("workflow_state") or "Draft"
		if doc.docstatus != 0 or state != "Draft":
			frappe.throw(_("Only draft advances can be edited"))
		doc.check_permission("write")
	else:
		doc = frappe.new_doc(DOCTYPE)
		roles = set(frappe.get_roles())
		own_employee = frappe.db.get_value("Employee", {"user_id": frappe.session.user, "status": "Active"})
		employee = data.get("employee") if roles.intersection(CHOOSE_EMPLOYEE_ROLES) else own_employee
		if not employee:
			frappe.throw(_("No active Employee is linked to your user"))
		doc.employee = employee
		doc.posting_date = today()
		doc.company = frappe.db.get_value("Employee", employee, "company")
		doc.currency = get_advance_currency(employee, doc.company)
		doc.update(get_employee_approvers(employee))

	if not (data.get("purpose") or "").strip():
		frappe.throw(_("Purpose is mandatory"))
	if flt(data.get("advance_amount")) <= 0:
		frappe.throw(_("Advance Amount must be greater than zero"))
	doc.purpose = data.purpose
	doc.advance_amount = flt(data.advance_amount)

	doc.save()
	link_attachments(doc.name, data.get("attachments") or [], DOCTYPE)

	if cint(submit):
		submit_for_approval(doc)
	return doc.name


def submit_for_approval(doc):
	if not get_workflow_name(DOCTYPE):
		return
	doc.reload()
	if not doc.get(LEVEL_FIELDS[0]):
		frappe.throw(
			_("No Advance Approver is set for employee {0}. Ask HR to set the approvers.").format(doc.employee)
		)
	actions = [t.action for t in get_transitions(doc)]
	if not actions:
		frappe.throw(_("You are not allowed to submit this advance for approval"))
	apply_workflow(doc.as_dict(), "Submit" if "Submit" in actions else actions[0])


@frappe.whitelist()
def apply_advance_action(name: str, action: str) -> str:
	doc = frappe.get_doc(DOCTYPE, name)
	if action not in [t.action for t in get_transitions(doc)]:
		frappe.throw(_("Not a valid Workflow Action"))
	apply_workflow(doc.as_dict(), action)
	return name


def get_advance_print_context(doc) -> dict:
	"""Data the "Employee Advance Page" print format shows, laid out like the advance page.

	Called from Jinja while printing, where read permission on the advance is already checked.
	"""
	state = doc.get("workflow_state") or ("Draft" if doc.docstatus == 0 else doc.status)
	return {
		"state": state,
		"employee": get_employee_details(doc.employee, check_permission=False) if doc.employee else {},
		"approval_levels": get_approval_levels(doc, state, get_level_fields()),
		"timeline": get_timeline(doc),
		"attachments": get_attachments(doc.name),
		"claims": get_linked_claims(doc.name),
		"owner_name": get_fullname(doc.owner),
	}
