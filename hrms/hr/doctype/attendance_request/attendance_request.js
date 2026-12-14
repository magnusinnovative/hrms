// Copyright (c) 2018, Frappe Technologies Pvt. Ltd. and contributors
// For license information, please see license.txt
frappe.ui.form.on("Attendance Request", {
	refresh(frm) {
		frm.trigger("show_attendance_warnings");
		frm.trigger("set_absent_dates_options");
	},

	set_absent_dates_options(frm) {
		if (!frm.get_field("absent_dates") || !frm.is_new() || !frm.doc.employee) return;

		frappe.call({
			method: "hrms.hr.doctype.attendance_request.attendance_request.get_absent_dates",
			args: { employee: frm.doc.employee },
			callback(r) {
				const ranges = r.message || [];
				frm.set_df_property(
					"absent_dates",
					"options",
					[{ label: "", value: "" }].concat(
						ranges.map((d) => ({ label: d.label, value: d.value })),
					),
				);
				frm.set_df_property(
					"absent_dates",
					"description",
					ranges.length
						? __(
								"Pick a past date marked Absent, Half Day or Missing Out Punch to fill From Date and To Date",
							)
						: __("No Absent, Half Day or Missing Out Punch dates found in the last 60 days"),
				);
			},
		});
	},

	absent_dates(frm) {
		if (!frm.doc.absent_dates) return;

		const [from_date, to_date] = frm.doc.absent_dates.split("|");
		if (!from_date || !to_date) return;

		// set to_date first so that from_date never ends up after to_date
		frm.set_value("to_date", to_date);
		frm.set_value("from_date", from_date);
	},

	show_attendance_warnings(frm) {
		if (!frm.is_new() && frm.doc.docstatus === 0) {
			frm.dashboard.clear_headline();

			frm.call("get_attendance_warnings").then((r) => {
				if (r.message?.length) {
					frm.dashboard.reset();
					frm.dashboard.add_section(
						frappe.render_template("attendance_warnings", {
							warnings: r.message || [],
						}),
						__("Attendance Warnings"),
					);
					frm.dashboard.show();
				}
			});
		}
	},

	employee(frm) {
		frm.set_value("absent_dates", "");
		frm.trigger("set_absent_dates_options");
		if (frm.doc.employee && frm.doc.from_date && !frm.doc.shift) {
			frm.trigger("set_employee_shift");
		}
	},

	from_date(frm) {
		if (frm.doc.employee && frm.doc.from_date && !frm.doc.shift) {
			frm.trigger("set_employee_shift");
		}
	},

	set_employee_shift(frm) {
		if (!frm.doc.employee || !frm.doc.from_date) return;

		frappe.call({
			method: "hrms.hr.doctype.attendance.attendance.get_employee_shift",
			args: {
				employee: frm.doc.employee,
				for_date: frm.doc.from_date,
				consider_default_shift: true,
			},
			callback(r) {
				if (r.message && !frm.doc.shift) {
					frm.set_value("shift", r.message);
				}
			},
		});
	},
});
