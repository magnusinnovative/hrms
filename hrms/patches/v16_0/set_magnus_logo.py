import frappe

LOGO = "/assets/hrms/images/magnus_logo_black.png"


def execute():
	"""Use the Magnus logo on the login page and the desk apps screen."""
	changed = False
	for doctype in ("Website Settings", "Navbar Settings"):
		if not frappe.db.get_single_value(doctype, "app_logo"):
			frappe.db.set_single_value(doctype, "app_logo", LOGO)
			changed = True

	if changed:
		frappe.clear_cache()
