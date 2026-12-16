import frappe

from hrms.patches.v16_0.setup_expense_claim_page import add_sidebar_links


def execute():
	"""Add "New Employee Advance" (the Employee Advance page) below the Employee Advance sidebar links."""
	add_sidebar_links("Employee Advance", "employee-advance-view", "New Employee Advance")
	frappe.clear_cache()
