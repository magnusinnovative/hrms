import json

import frappe

# Built-in dashboards replaced by the HR Dashboard page, and the tab each one opens
REPLACED_DASHBOARDS = {"Expense Claims": "expenses", "Attendance": "attendance"}


def execute():
	"""Point sidebar "Dashboard" links for Expense Claims / Attendance to the HR Dashboard page.

	Covers the workspace sidebars and merged / customized `Sidebar` records (such as the "HR"
	sidebar), which live only in the database and are not updated from the app's files.

	The desk identifies a sidebar link by its type, target, url and filters (not route options)
	and shows each identity once. So when one sidebar holds both links, they get distinct
	`filters` (a tab marker, unused by Page links) to keep both visible.
	"""
	for item_doctype in ("Workspace Sidebar Item", "Sidebar Item"):
		if not frappe.db.table_exists(item_doctype):
			continue

		for dashboard, tab in REPLACED_DASHBOARDS.items():
			for name in frappe.get_all(
				item_doctype, filters={"link_type": "Dashboard", "link_to": dashboard}, pluck="name"
			):
				frappe.db.set_value(
					item_doctype,
					name,
					{
						"link_type": "Page",
						"link_to": "hr-dashboard",
						"url": None,
						"route_options": json.dumps({"tab": tab}),
						"filters": json.dumps([["HR Dashboard", "tab", "=", tab]]),
						"open_in_new_tab": 0,
					},
					update_modified=False,
				)

	frappe.clear_cache()
