// Copyright (c) 2018, Frappe Technologies Pvt. Ltd. and contributors
// For license information, please see license.txt

frappe.ui.form.on("Shift Type", {
	refresh: function (frm) {
		if (frm.doc.__islocal) return;

		hrms.add_shift_tools_button_to_form(frm, {
			action: "Assign Shift",
			shift_type: frm.doc.name,
		});

		frm.add_custom_button(__("Mark Attendance"), () => {
			if (!frm.doc.enable_auto_attendance) {
				frm.scroll_to_field("enable_auto_attendance");
				frappe.throw(__("Please Enable Auto Attendance and complete the setup first."));
			}

			if (!frm.doc.process_attendance_after) {
				frm.scroll_to_field("process_attendance_after");
				frappe.throw(__("Please set {0}.", [__("Process Attendance After").bold()]));
			}

			if (!frm.doc.last_sync_of_checkin) {
				frm.scroll_to_field("last_sync_of_checkin");
				frappe.throw(__("Please set {0}.", [__("Last Sync of Checkin").bold()]));
			}

			frm.call({
				doc: frm.doc,
				method: "process_auto_attendance",
				freeze: true,
				args: {
					is_manually_triggered: true,
				},
				callback: (r) => {
					frappe.msgprint(__(r.message));
				},
			});
		});

		if (frappe.user.has_role(["HR Manager", "System Manager"])) {
			frm.add_custom_button(__("Fix Absent with Punches"), () =>
				show_fix_absent_dialog(frm),
			);
		}
	},

	auto_update_last_sync: function (frm) {
		if (frm.doc.auto_update_last_sync) {
			frm.set_value("last_sync_of_checkin", "");
		}
	},

	allow_overtime: function (frm) {
		if (!frm.doc.allow_overtime) {
			frm.set_value("overtime_type", "");
		}
	},
});

// Absent attendance whose punch out (or in) fell outside the shift window was not counted.
// After widening the window, this lists such days and marks them again from all their punches.
function show_fix_absent_dialog(frm) {
	const dialog = new frappe.ui.Dialog({
		title: __("Fix Absent with Punches"),
		size: "large",
		fields: [
			{
				fieldtype: "HTML",
				fieldname: "help",
				options: `<p class="text-muted small">${__(
					"Lists Absent attendance of this shift where a punch of the same day was left out because it was outside the shift window. Widen 'Allow check-out after shift end time' / 'Begin check-in before shift start time' and save the shift first, then re-mark the days shown as 'Will be fixed'.",
				)}</p>`,
			},
			{
				fieldtype: "Date",
				fieldname: "from_date",
				label: __("From Date"),
				reqd: 1,
				default: frappe.datetime.month_start(),
			},
			{ fieldtype: "Column Break" },
			{
				fieldtype: "Date",
				fieldname: "to_date",
				label: __("To Date"),
				reqd: 1,
				default: frappe.datetime.add_days(frappe.datetime.get_today(), -1),
			},
			{ fieldtype: "Section Break" },
			{ fieldtype: "HTML", fieldname: "result" },
		],
		primary_action_label: __("Check"),
		primary_action: (values) => check(values),
	});

	const check = (values) => {
		frm.call({
			doc: frm.doc,
			method: "get_absent_with_left_out_punches",
			args: values,
			freeze: true,
			callback: (r) => {
				const rows = r.message || [];
				const fixable = rows.filter((d) => d.fixable).length;
				dialog.fields_dict.result.$wrapper.html(render_rows(rows, false));
				if (!fixable) {
					dialog.set_primary_action(__("Check"), check);
					return;
				}
				dialog.set_primary_action(__("Re-mark {0} Attendance", [fixable]), () => {
					frappe.confirm(
						__(
							"Cancel {0} Absent attendance and mark them again from all punches of the day?",
							[fixable],
						),
						() => remark(dialog.get_values()),
					);
				});
			},
		});
	};

	const remark = (values) => {
		frm.call({
			doc: frm.doc,
			method: "remark_absent_with_left_out_punches",
			args: values,
			freeze: true,
			freeze_message: __("Marking attendance..."),
			callback: (r) => {
				dialog.fields_dict.result.$wrapper.html(render_rows(r.message || [], true));
				dialog.set_primary_action(__("Check"), check);
				frappe.show_alert({ message: __("Attendance re-marked"), indicator: "green" });
			},
		});
	};

	const render_rows = (rows, done) => {
		if (!rows.length) return `<p class="text-muted">${__("Nothing to fix.")}</p>`;
		const body = rows
			.map((d) => {
				let result;
				if (done) {
					result = d.new_attendance
						? `${frappe.utils.get_form_link("Attendance", d.new_attendance, true)}: <b>${__(d.new_status)}</b>`
						: __("Not marked");
				} else {
					result = d.fixable
						? `<span class="indicator-pill green">${__("Will be fixed")}</span>`
						: `<span class="indicator-pill gray">${frappe.utils.escape_html(d.reason || "")}</span>`;
				}
				return `<tr>
					<td>${frappe.datetime.str_to_user(d.attendance_date)}</td>
					<td>${frappe.utils.escape_html(d.employee_name || d.employee)}</td>
					<td>${frappe.utils.get_form_link("Attendance", d.name, true)}</td>
					<td>${d.punches}</td>
					<td>${result}</td>
				</tr>`;
			})
			.join("");
		return `<div style="max-height: 400px; overflow-y: auto">
			<table class="table table-bordered table-sm">
				<thead><tr>
					<th>${__("Date")}</th><th>${__("Employee")}</th><th>${__("Absent Attendance")}</th>
					<th>${__("Punches")}</th><th>${done ? __("New Attendance") : __("Status")}</th>
				</tr></thead>
				<tbody>${body}</tbody>
			</table>
		</div>`;
	};

	dialog.show();
}
