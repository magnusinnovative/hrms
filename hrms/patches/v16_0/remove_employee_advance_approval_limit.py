import re

import frappe

AMOUNT_LIMIT = re.compile(r"doc\.advance_amount\s*(<=|<|>=|>|==)\s*[\d.]+\s+and\s+")


def execute():
	"""Let the advance approver approve or reject any amount.

	The site's "Employee Advance Approval" workflow allowed Approve / Reject only up to 5000 and had no
	step for larger advances, so those stayed pending with no one able to act (as for Expense Claims,
	there is no amount limit on approval).
	"""
	for name in frappe.get_all("Workflow", filters={"document_type": "Employee Advance"}, pluck="name"):
		workflow = frappe.get_doc("Workflow", name)
		changed = False
		for transition in workflow.transitions:
			condition = AMOUNT_LIMIT.sub("", transition.condition or "")
			if condition != (transition.condition or ""):
				transition.condition = condition
				changed = True
		if changed:
			workflow.flags.ignore_permissions = True
			workflow.save()
