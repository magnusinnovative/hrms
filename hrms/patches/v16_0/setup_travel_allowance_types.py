import frappe

TRAVEL_TYPES = [
	"Fuel Reimbursement",
	"Bus / Train Fare",
	"Taxi / Auto",
	"Flight",
	"Parking / Toll",
	"Other Travel",
]


def execute():
	setup_travel_allowance()
	link_existing_bills()


def setup_travel_allowance():
	"""Travel Allowance gets a Travel Type; Fuel Reimbursement needs Mode of Travel and KM."""
	if not frappe.db.exists("Expense Claim Type", "Travel Allowance"):
		return
	doc = frappe.get_doc("Expense Claim Type", "Travel Allowance")
	if doc.sub_types:
		return  # already configured on this site, keep it
	doc.sub_type_label = "Travel Type"
	doc.sub_types = "\n".join(TRAVEL_TYPES)
	doc.travel_detail_sub_types = "Fuel Reimbursement"
	doc.flags.ignore_permissions = True
	doc.save()


def link_existing_bills():
	"""Fill the multi-bill list from the single bill field and attach those files to their claims."""
	rows = frappe.get_all(
		"Expense Claim Detail",
		filters={"parenttype": "Expense Claim", "bill_attachment": ["is", "set"]},
		fields=["name", "parent", "bill_attachment", "bill_attachments"],
	)
	for row in rows:
		if not row.bill_attachments:
			frappe.db.set_value(
				"Expense Claim Detail",
				row.name,
				"bill_attachments",
				row.bill_attachment,
				update_modified=False,
			)
		owner = frappe.db.get_value("Expense Claim", row.parent, "owner")
		for file in frappe.get_all(
			"File",
			filters={"file_url": row.bill_attachment, "attached_to_name": ["is", "not set"], "owner": owner},
			pluck="name",
		):
			frappe.db.set_value(
				"File",
				file,
				{"attached_to_doctype": "Expense Claim", "attached_to_name": row.parent},
				update_modified=False,
			)
