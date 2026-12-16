import json

import frappe

COMPANY_EXPENSE_TYPES = [
	"Asset Purchase",
	"Courier",
	"Hostel Expense",
	"Stationary Expense",
	{
		"expense_type": "Incentive",
		"sub_type_label": "Incentive Head",
		"sub_types": "Faculty Reference Incentive\nRM Incentive\nSpecial Allowance",
	},
	{
		"expense_type": "Refund",
		"sub_type_label": "Refund Type",
		"sub_types": "Registration Refund\nAdmission Refund\nDiscontinue Refund",
		"requires_student_details": 1,
	},
	"Hiring",
	"Legal Expense",
	"Food & Beverage",
	"Maintenance",
	"Training",
	"Staff Welfare",
	"Student Welfare",
]
PERSONAL_EXPENSE_TYPES = ["Travel Allowance", "Food Allowance", "Other Expense"]

PAGE = "expense-claim-view"
CLAIM_DETAIL_FIELDS = [
	"claim_details_section",
	"claim_type",
	"expense_category",
	"expense_sub_type",
	"requires_student_details",
	"column_break_claim_details",
	"claim_description",
	"expected_approval_date",
	"student_details_section",
	"student_name",
	"student_mid",
	"rm_name",
	"column_break_student",
	"orientation_manager_name",
	"total_fee_paid",
	"admission_date",
	"reason_for_cancellation",
]


def execute():
	create_expense_claim_types()
	update_customized_field_order()
	add_sidebar_links()
	frappe.clear_cache()


def create_expense_claim_types():
	for claim_category, types in (
		("Company Expense", COMPANY_EXPENSE_TYPES),
		("Personal Expense", PERSONAL_EXPENSE_TYPES),
	):
		for values in types:
			values = {"expense_type": values} if isinstance(values, str) else dict(values)
			if frappe.db.exists("Expense Claim Type", values["expense_type"]):
				continue
			doc = frappe.get_doc({"doctype": "Expense Claim Type", "claim_category": claim_category, **values})
			doc.insert(ignore_permissions=True)


def update_customized_field_order():
	"""A customized field order hides fields it does not list: add the claim fields to it."""
	setter = frappe.db.get_value(
		"Property Setter",
		{"doc_type": "Expense Claim", "property": "field_order"},
		["name", "value"],
		as_dict=True,
	)
	if not setter:
		return
	order = json.loads(setter.value)
	if "claim_type" in order:
		return
	order = [f for f in order if f not in CLAIM_DETAIL_FIELDS]
	position = order.index("expense_details") if "expense_details" in order else len(order)
	order[position:position] = CLAIM_DETAIL_FIELDS
	frappe.db.set_value("Property Setter", setter.name, "value", json.dumps(order))


def add_sidebar_links(doctype="Expense Claim", page=PAGE, label="New Expense Claim"):
	"""Add a link to the page (e.g. "New Expense Claim") below each sidebar link to the doctype list."""
	for item_doctype, parent_doctype in (
		("Workspace Sidebar Item", "Workspace Sidebar"),
		("Sidebar Item", "Sidebar"),
	):
		if not frappe.db.table_exists(item_doctype):
			continue
		claim_links = frappe.get_all(
			item_doctype,
			filters={"link_type": "DocType", "link_to": doctype, "parenttype": parent_doctype},
			fields=["parent", "idx", "indent", "child", "parentfield"],
		)
		for link in claim_links:
			if frappe.db.exists(item_doctype, {"parent": link.parent, "link_to": page}):
				continue
			item = frappe.qb.DocType(item_doctype)
			(
				frappe.qb.update(item)
				.set(item.idx, item.idx + 1)
				.where((item.parent == link.parent) & (item.idx > link.idx))
				.run()
			)
			frappe.get_doc(
				{
					"doctype": item_doctype,
					"parent": link.parent,
					"parenttype": parent_doctype,
					"parentfield": link.parentfield,
					"idx": link.idx + 1,
					"type": "Link",
					"label": label,
					"link_type": "Page",
					"link_to": page,
					"icon": "plus",
					"indent": link.indent,
					"child": link.child,
				}
			).db_insert()
