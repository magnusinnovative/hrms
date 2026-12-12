import frappe

WORKFLOW = "Expense Approval"
LEVELS = (
	(1, "expense_approver"),
	(2, "custom_expense_approver_l2"),
	(3, "custom_expense_approver_l3"),
	(4, "custom_expense_approver_l4"),
)


def execute():
	"""Expense claims go through every approver set on them (L1 -> L2 -> L3 -> L4), then payment.

	Rewrites the site's "Expense Approval" workflow (created on the site, not shipped by the app).
	Levels without an approver are skipped; there is no amount limit on approval.
	"""
	if not frappe.db.exists("Workflow", WORKFLOW):
		return

	workflow = frappe.get_doc("Workflow", WORKFLOW)
	if workflow.document_type != "Expense Claim":
		return

	meta = frappe.get_meta("Expense Claim")
	levels = [(n, f) for n, f in LEVELS if meta.has_field(f)]

	for state in [f"Pending L{n} Approval" for n, _f in levels] + ["Draft", "Approved", "Rejected", "Payment Completed"]:
		if not frappe.db.exists("Workflow State", state):
			frappe.get_doc({"doctype": "Workflow State", "workflow_state_name": state}).insert(
				ignore_permissions=True
			)
	for action in ("Submit", "Approve", "Reject", "Mark As Paid"):
		if not frappe.db.exists("Workflow Action Master", action):
			frappe.get_doc({"doctype": "Workflow Action Master", "workflow_action_name": action}).insert(
				ignore_permissions=True
			)

	existing = {s.state: s for s in workflow.states}
	workflow.states = []

	def add_state(state, doc_status, approval_status):
		old = existing.get(state)
		workflow.append(
			"states",
			{
				"state": state,
				"doc_status": str(doc_status),
				"allow_edit": old.allow_edit if old else "All",
				"update_field": "approval_status",
				"update_value": approval_status,
			},
		)

	add_state("Draft", 0, "Draft")
	for n, _f in levels:
		add_state(f"Pending L{n} Approval", 0, f"Pending L{n} Approval")
	add_state("Approved", 1, "Approved")
	add_state("Rejected", 0, "Rejected")
	add_state("Payment Completed", 1, "Approved")

	workflow.transitions = []

	def add_transition(state, action, next_state, condition):
		workflow.append(
			"transitions",
			{
				"state": state,
				"action": action,
				"next_state": next_state,
				"allowed": "All",
				"allow_self_approval": 1,
				"condition": condition,
			},
		)

	add_transition("Draft", "Submit", "Pending L1 Approval", None)
	for i, (n, fieldname) in enumerate(levels):
		state = f"Pending L{n} Approval"
		is_approver = f"frappe.session.user == doc.{fieldname}"
		later = levels[i + 1 :]
		# approve: move to the next level that has an approver, else to Approved
		no_earlier_next = []
		for next_n, next_field in later:
			condition = " and ".join([is_approver, *no_earlier_next, f"doc.{next_field}"])
			add_transition(state, "Approve", f"Pending L{next_n} Approval", condition)
			no_earlier_next.append(f"not doc.{next_field}")
		add_transition(state, "Approve", "Approved", " and ".join([is_approver, *no_earlier_next]))
		add_transition(state, "Reject", "Rejected", is_approver)

	accountant = "frappe.session.user == doc.custom_accountant" if meta.has_field("custom_accountant") else None
	add_transition("Approved", "Mark As Paid", "Payment Completed", accountant)

	workflow.flags.ignore_permissions = True
	workflow.save()
	sync_approval_status(workflow)


def sync_approval_status(workflow):
	"""Fix draft claims whose Approval Status was reset on save (permlevel 1 field)."""
	for state in workflow.states:
		if state.update_field != "approval_status" or state.evaluate_as_expression or state.doc_status != "0":
			continue
		frappe.db.sql(
			"""update `tabExpense Claim` set approval_status = %s
			where docstatus = 0 and workflow_state = %s and ifnull(approval_status, '') != %s""",
			(state.update_value, state.state, state.update_value),
		)
