# Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
# For license information, please see license.txt

"""Backend for the Expense Claim page (create, view and approve claims)."""

import re

import frappe
from frappe import _
from frappe.model.workflow import apply_workflow, get_transitions, get_workflow_name
from frappe.utils import cint, cstr, flt, get_fullname, today

import erpnext

from hrms.hr.doctype.expense_claim.expense_claim import get_bill_urls, get_sub_types

CHOOSE_EMPLOYEE_ROLES = ("HR Manager", "HR User", "System Manager")
FULL_FORM_ROLES = ("HR Manager", "HR User", "System Manager", "Accounts User", "Accounts Manager")
# Company Expense: Expense Category / sub type are chosen on the claim.
# Personal Expense: they are chosen per item and the claim's own are set from the first item.
HEADER_FIELDS = (
	"claim_type",
	"expense_category",
	"expense_sub_type",
	"claim_description",
	"student_name",
	"student_mid",
	"rm_name",
	"orientation_manager_name",
	"total_fee_paid",
	"admission_date",
	"reason_for_cancellation",
)
ROW_FIELDS = (
	"expense_date",
	"expense_type",
	"expense_sub_type",
	"description",
	"payment_to",
	"payment_mode",
	"amount",
	"mode_of_travel",
	"distance_km",
	"bill_attachments",
)
EMPLOYEE_FIELDS = (
	"name",
	"employee_name",
	"designation",
	"department",
	"branch",
	"date_of_joining",
	"company",
	"company_email",
	"personal_email",
	"prefered_email",
	"cell_number",
	"image",
	"employment_type",
	"reports_to",
	"user_id",
)
LEVEL_FIELDS = (
	"expense_approver",
	"custom_expense_approver_l2",
	"custom_expense_approver_l3",
	"custom_expense_approver_l4",
)


@frappe.whitelist()
def get_claim_context(name: str | None = None, employee: str | None = None) -> dict:
	roles = set(frappe.get_roles())
	can_choose_employee = bool(roles.intersection(CHOOSE_EMPLOYEE_ROLES))
	context = {
		"categories": get_categories(),
		"can_choose_employee": can_choose_employee,
		"can_open_full_form": bool(roles.intersection(FULL_FORM_ROLES)),
	}

	if name:
		doc = frappe.get_doc("Expense Claim", name)
		doc.check_permission("read")
		context.update(get_claim_details(doc))
		employee = doc.employee
	else:
		frappe.has_permission("Expense Claim", "create", throw=True)
		context["can_edit"] = True
		if not (employee and can_choose_employee):
			employee = frappe.db.get_value("Employee", {"user_id": frappe.session.user, "status": "Active"})

	if employee:
		context["employee"] = get_employee_details(employee)
		if not name:
			context["approval_levels"] = get_employee_approval_levels(employee)
		context["can_change_photo"] = context["employee"].get("user_id") == frappe.session.user or bool(
			frappe.has_permission("Employee", "write", employee)
		)
	return context


def get_categories() -> list[dict]:
	categories = frappe.get_all(
		"Expense Claim Type",
		filters={"claim_category": ["is", "set"]},
		fields=[
			"name",
			"claim_category",
			"sub_type_label",
			"sub_types",
			"travel_detail_sub_types",
			"requires_student_details",
		],
		order_by="creation asc",
	)
	for category in categories:
		category["sub_types"] = get_sub_types(category.sub_types)
		category["travel_detail_sub_types"] = get_sub_types(category.travel_detail_sub_types)
	return categories


def get_employee_details(employee: str, check_permission: bool = True) -> dict:
	details = frappe.db.get_value("Employee", employee, EMPLOYEE_FIELDS, as_dict=True)
	if not details:
		frappe.throw(_("Employee {0} not found").format(employee))
	if check_permission and details.user_id != frappe.session.user:
		frappe.has_permission("Employee", "read", employee, throw=True)
	details["email"] = details.prefered_email or details.company_email or details.personal_email
	details["currency"] = erpnext.get_company_currency(details.company)
	return details


def get_employee_approval_levels(employee: str) -> list[dict]:
	"""Approvers a new claim will get from the employee (the claim fetches the same fields)."""
	meta = frappe.get_meta("Employee")
	fields = [f for f in (*LEVEL_FIELDS, "custom_accountant") if meta.has_field(f)]
	approvers = frappe._dict(frappe.db.get_value("Employee", employee, fields, as_dict=True) or {})
	return get_approval_levels(approvers, "Draft")


def get_claim_details(doc) -> dict:
	transitions = []
	if get_workflow_name("Expense Claim") and doc.docstatus < 2:
		transitions = [t.action for t in get_transitions(doc)]

	state = doc.get("workflow_state") or doc.approval_status or "Draft"
	editable = doc.docstatus == 0 and state == "Draft" and bool(doc.has_permission("write"))
	reviewing = doc.docstatus == 0 and state.startswith("Pending") and bool(transitions)

	claim = doc.as_dict(convert_dates_to_str=True)
	claim["state"] = state
	claim["owner_name"] = get_fullname(doc.owner)
	return {
		"claim": claim,
		"can_edit": editable,
		"can_review": reviewing,
		"transitions": [] if editable else transitions,
		"attachments": get_attachments(doc),
		"timeline": get_timeline(doc),
		"approval_levels": get_approval_levels(doc, state),
	}


def get_attachments(doc) -> list[dict]:
	"""Supporting documents of the claim; bills are shown against their items instead."""
	bills = {url for row in doc.expenses for url in get_bill_urls(row.bill_attachments)}
	files = frappe.get_all(
		"File",
		filters={"attached_to_doctype": "Expense Claim", "attached_to_name": doc.name},
		fields=["name", "file_name", "file_url", "file_size"],
		order_by="creation asc",
	)
	return [f for f in files if f.file_url not in bills]


def get_workflow_history(name: str, doctype: str = "Expense Claim") -> list[dict]:
	return frappe.get_all(
		"Comment",
		filters={"reference_doctype": doctype, "reference_name": name, "comment_type": "Workflow"},
		fields=["content", "owner", "creation"],
		order_by="creation asc",
	)


def get_timeline(doc) -> list[dict]:
	timeline = [
		{
			"title": _("Draft Created"),
			"user": get_fullname(doc.owner),
			"time": cstr(doc.creation),
			"status": "done",
		}
	]
	previous = "Draft"
	for entry in get_workflow_history(doc.name, doc.doctype):
		state = entry.content
		if previous == "Draft" and state.startswith("Pending"):
			title = _("Submitted for Approval")
		elif previous.startswith("Pending") and state != "Rejected":
			title = _("{0} Approved").format(get_level_label(previous) or _(doc.doctype))
		else:
			title = _(state)
		timeline.append(
			{
				"title": title,
				"user": get_fullname(entry.owner),
				"time": cstr(entry.creation),
				"status": "rejected" if state == "Rejected" else "done",
			}
		)
		previous = state

	if previous.startswith("Pending"):
		timeline.append({"title": _(previous), "status": "pending"})
	elif previous == "Approved" and doc.docstatus == 1:
		timeline.append({"title": _("Pending Payment"), "status": "pending"})
	return timeline


def get_level_label(state: str) -> str | None:
	match = re.search(r"L(\d)", cstr(state))
	return f"L{match.group(1)}" if match else None


def get_approval_levels(doc, state: str, level_fields: tuple = LEVEL_FIELDS) -> list[dict]:
	"""Approver levels set on the document, with each level's status taken from the workflow history.

	`doc` is the document, or the Employee's approver values for a new one.
	"""
	acted = {}
	previous = "Draft"
	history = get_workflow_history(doc.name, doc.doctype) if doc.get("doctype") and doc.get("name") else []
	for entry in history:
		level = get_level_label(previous)
		if previous.startswith("Pending") and level:
			acted[level] = {
				"status": "Rejected" if entry.content == "Rejected" else "Approved",
				"by": get_fullname(entry.owner),
				"time": cstr(entry.creation),
			}
		previous = entry.content

	current = get_level_label(state) if state.startswith("Pending") else None
	finished = state in ("Approved", "Payment Completed")
	rejected = state == "Rejected"

	levels = []
	for idx, fieldname in enumerate(level_fields, start=1):
		approver = doc.get(fieldname)
		level = f"L{idx}"
		if not approver and level not in acted:
			continue
		entry = {"level": level, "approver": get_fullname(approver) if approver else ""}
		if level in acted:
			entry.update(acted[level])
		elif level == current:
			entry["status"] = "Pending"
		elif rejected:
			entry["status"] = "Not Reached"
		elif finished:
			# claims approved before multi-level approval was set up
			entry["status"] = "Not Required"
		else:
			entry["status"] = "Waiting" if state != "Draft" else "Not Started"
		levels.append(entry)

	if doc.get("custom_accountant") or state == "Payment Completed":
		levels.append(
			{
				"level": _("Payment"),
				"approver": get_fullname(doc.custom_accountant) if doc.get("custom_accountant") else "",
				"status": {
					"Payment Completed": "Paid",
					"Approved": "Pending",
					"Draft": "Not Started",
					"Rejected": "Not Reached",
				}.get(
					state, "Waiting"
				),
			}
		)
	return levels


@frappe.whitelist()
def save_claim(data: str | dict, submit: int = 0) -> str:
	data = frappe._dict(frappe.parse_json(data))

	if data.get("name"):
		doc = frappe.get_doc("Expense Claim", data.name)
		state = doc.get("workflow_state") or "Draft"
		if doc.docstatus != 0 or state != "Draft":
			frappe.throw(_("Only draft claims can be edited"))
		doc.check_permission("write")
	else:
		doc = frappe.new_doc("Expense Claim")
		roles = set(frappe.get_roles())
		own_employee = frappe.db.get_value("Employee", {"user_id": frappe.session.user, "status": "Active"})
		employee = data.get("employee") if roles.intersection(CHOOSE_EMPLOYEE_ROLES) else own_employee
		if not employee:
			frappe.throw(_("No active Employee is linked to your user"))
		doc.employee = employee
		doc.posting_date = today()

	for fieldname in HEADER_FIELDS:
		doc.set(fieldname, data.get(fieldname))

	doc.set("expenses", [])
	for row in data.get("expenses") or []:
		row = frappe._dict(row)
		values = {fieldname: row.get(fieldname) for fieldname in ROW_FIELDS}
		if data.get("claim_type") == "Company Expense":
			values["expense_type"] = values["expense_type"] or data.get("expense_category")
		values["sanctioned_amount"] = flt(row.amount)
		doc.append("expenses", values)

	set_accounting_defaults(doc)
	doc.save()
	link_attachments(doc.name, data.get("attachments") or [])

	if cint(submit):
		submit_for_approval(doc)
	return doc.name


def set_accounting_defaults(doc):
	company = doc.company or frappe.db.get_value("Employee", doc.employee, "company")
	company_currency = erpnext.get_company_currency(company)
	doc.currency = doc.currency or company_currency
	if doc.currency == company_currency:
		doc.exchange_rate = 1
	if not doc.payable_account:
		doc.payable_account = frappe.get_cached_value(
			"Company", company, "default_expense_claim_payable_account"
		) or frappe.get_cached_value("Company", company, "default_payable_account")
	cost_center = doc.cost_center or erpnext.get_default_cost_center(company)
	doc.cost_center = cost_center
	for row in doc.expenses:
		row.cost_center = row.cost_center or cost_center


def link_attachments(name: str, files: list[str], doctype: str = "Expense Claim"):
	"""Attach files uploaded on the page before the document existed."""
	for file_name in files:
		file = frappe.db.get_value(
			"File", file_name, ["owner", "attached_to_doctype", "attached_to_name"], as_dict=True
		)
		if not file or file.owner != frappe.session.user:
			continue
		if file.attached_to_doctype and file.attached_to_name:
			continue
		frappe.db.set_value(
			"File", file_name, {"attached_to_doctype": doctype, "attached_to_name": name}
		)


def submit_for_approval(doc):
	if not get_workflow_name("Expense Claim"):
		return
	doc.reload()
	if not doc.expense_approver:
		frappe.throw(
			_("No Expense Approver is set for employee {0}. Ask HR to set the approvers.").format(
				doc.employee
			)
		)
	actions = [t.action for t in get_transitions(doc)]
	if not actions:
		frappe.throw(_("You are not allowed to submit this claim for approval"))
	apply_workflow(doc.as_dict(), "Submit" if "Submit" in actions else actions[0])


@frappe.whitelist()
def apply_claim_action(name: str, action: str, rows: str | list | None = None) -> str:
	"""Run a workflow action from the page, saving approved amounts and remarks first."""
	doc = frappe.get_doc("Expense Claim", name)
	if action not in [t.action for t in get_transitions(doc)]:
		frappe.throw(_("Not a valid Workflow Action"))

	rows = {row["name"]: row for row in (frappe.parse_json(rows) or [])}
	changed = False
	if rows and doc.docstatus == 0:
		for expense in doc.expenses:
			row = rows.get(expense.name)
			if not row:
				continue
			expense.sanctioned_amount = flt(row.get("sanctioned_amount"))
			expense.approver_remark = row.get("approver_remark")
			changed = True

	if not doc.payable_account or not doc.cost_center:
		set_accounting_defaults(doc)
		changed = True
	if changed:
		doc.save()

	apply_workflow(doc.as_dict(), action)
	return name


@frappe.whitelist()
def set_employee_photo(employee: str, file_url: str) -> str:
	user_id = frappe.db.get_value("Employee", employee, "user_id")
	if user_id != frappe.session.user:
		frappe.has_permission("Employee", "write", employee, throw=True)
	frappe.db.set_value("Employee", employee, "image", file_url)
	return file_url


def get_claim_print_context(doc) -> dict:
	"""Data the "Expense Claim Page" print format shows, laid out like the claim page.

	Called from Jinja while printing, where read permission on the claim is already checked,
	so the employee details are read without a separate Employee permission check.
	"""
	state = doc.get("workflow_state") or doc.get("approval_status") or "Draft"
	sub_type_label = (
		frappe.db.get_value("Expense Claim Type", doc.expense_category, "sub_type_label")
		if doc.get("expense_category")
		else None
	)
	return {
		"state": state,
		"sub_type_label": sub_type_label or _("Sub Type"),
		"employee": get_employee_details(doc.employee, check_permission=False) if doc.employee else {},
		"approval_levels": get_approval_levels(doc, state),
		"timeline": get_timeline(doc),
		"attachments": get_attachments(doc),
		"owner_name": get_fullname(doc.owner),
		"bills": {row.name: get_bill_urls(row.bill_attachments) or ([row.bill_attachment] if row.get("bill_attachment") else []) for row in doc.expenses},
	}
