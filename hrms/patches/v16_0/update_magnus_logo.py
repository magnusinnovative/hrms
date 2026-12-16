import frappe

LOGO = "/assets/hrms/images/magnus_logo_black.png"


def execute():
	"""Use the transparent Magnus logo (black; the white one is swapped in on the dark theme).

	Replaces any logo set before, including uploaded ones, which showed in a white box on the
	apps screen and the login page.
	"""
	for doctype in ("Website Settings", "Navbar Settings"):
		if frappe.db.get_single_value(doctype, "app_logo") != LOGO:
			frappe.db.set_single_value(doctype, "app_logo", LOGO)
	frappe.clear_cache()
