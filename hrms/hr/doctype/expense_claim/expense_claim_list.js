frappe.listview_settings["Expense Claim"] = {
	add_fields: ["company"],
	// New claims and list rows open the Expense Claim page instead of the form
	primary_action() {
		frappe.set_route("expense-claim-view", "new");
	},
	get_form_link(doc) {
		return `/desk/expense-claim-view/${encodeURIComponent(cstr(doc.name))}`;
	},
};
