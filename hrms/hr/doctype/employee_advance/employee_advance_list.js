frappe.listview_settings["Employee Advance"] = {
	add_fields: ["company"],
	// New advances and list rows open the Employee Advance page instead of the form
	primary_action() {
		frappe.set_route("employee-advance-view", "new");
	},
	get_form_link(doc) {
		return `/desk/employee-advance-view/${encodeURIComponent(cstr(doc.name))}`;
	},
};
