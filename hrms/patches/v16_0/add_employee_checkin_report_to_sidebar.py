import frappe

REPORT = "Employee Checkin Report"


def execute():
	"""Add the Employee Checkin Report below each sidebar link to the Shift Attendance report."""
	for item_doctype, parent_doctype in (
		("Workspace Sidebar Item", "Workspace Sidebar"),
		("Sidebar Item", "Sidebar"),
	):
		if not frappe.db.table_exists(item_doctype):
			continue
		links = frappe.get_all(
			item_doctype,
			filters={"link_type": "Report", "link_to": "Shift Attendance", "parenttype": parent_doctype},
			fields=["parent", "parentfield", "idx", "indent", "child", "icon"],
		)
		for link in links:
			if frappe.db.exists(item_doctype, {"parent": link.parent, "link_to": REPORT}):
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
					"label": REPORT,
					"link_type": "Report",
					"link_to": REPORT,
					"icon": link.icon,
					"indent": link.indent,
					"child": link.child,
				}
			).db_insert()
	frappe.clear_cache()
