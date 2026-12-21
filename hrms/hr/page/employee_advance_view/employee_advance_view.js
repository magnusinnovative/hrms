// Employee Advance page: request, view and approve advances (same layout as the Expense Claim page).
// Routes: /desk/employee-advance-view/new and /desk/employee-advance-view/<advance name>
// Styles: .ecv-* classes from hrms/public/scss/claim_page.scss
const EAV_API = "hrms.hr.page.employee_advance_view.employee_advance_view";
const EAV_STATE_COLORS = {
	Draft: "gray",
	Approved: "green",
	"Payment Completed": "blue",
	Rejected: "red",
	Cancelled: "red",
};
const EAV_LEVEL_COLORS = {
	Approved: "green",
	Paid: "blue",
	Pending: "orange",
	Rejected: "red",
};

frappe.pages["employee-advance-view"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Employee Advance"),
		single_column: true,
	});
	wrapper.advance_view = new EmployeeAdvanceView(page);
};

frappe.pages["employee-advance-view"].on_page_show = function (wrapper) {
	const name = frappe.get_route()[1];
	wrapper.advance_view?.load(name && name !== "new" ? decodeURIComponent(name) : null);
};

class EmployeeAdvanceView {
	constructor(page) {
		this.page = page;
		this.$wrap = $(`<div class="ecv"></div>`).appendTo(page.main);
		this.$wrap.on("click", "[data-action]", (e) => this.on_action(e));
		this.$wrap.on("input change", "[data-field]", (e) => this.on_field_change(e));
	}

	// ---------- loading ----------

	load(name, employee) {
		this.name = name;
		this.page.clear_actions();
		this.page.clear_inner_toolbar();
		this.page.clear_menu();
		this.page.clear_icons();
		this.$wrap.html(`<div class="ecv-loading text-muted">${__("Loading...")}</div>`);
		return frappe
			.call(`${EAV_API}.get_advance_context`, {
				name,
				employee: employee || frappe.utils.get_query_params().employee,
			})
			.then((r) => {
				this.ctx = r.message;
				this.advance = this.ctx.advance
					? JSON.parse(JSON.stringify(this.ctx.advance))
					: { purpose: "", advance_amount: null, state: "Draft" };
				this.pending_files = [];
				this.render();
			});
	}

	get editing() {
		return !!this.ctx.can_edit;
	}

	get submitted() {
		return this.advance.docstatus === 1;
	}

	get currency() {
		return this.advance.currency || this.ctx.employee?.currency;
	}

	money(value) {
		return format_currency(flt(value), this.currency);
	}

	esc(value) {
		return frappe.utils.escape_html(value == null ? "" : String(value));
	}

	// ---------- rendering ----------

	render() {
		this.set_header();
		this.section_no = 0;
		const main = [
			this.employee_html(),
			this.details_html(),
			this.settlement_html(),
			this.attachments_html(),
		].join("");

		this.$wrap.html(`
			<div class="ecv-layout">
				<div class="ecv-main">${main}${this.footer_html()}</div>
				<aside class="ecv-side">
					${this.summary_html()}
					${this.workflow_html()}
					${this.timeline_html()}
				</aside>
			</div>
		`);
		this.setup_employee_control();
	}

	// ---------- print / download ----------

	print_doc() {
		this.open_print("/printview", { trigger_print: 1 });
	}

	download_pdf() {
		this.open_print("/api/method/frappe.utils.print_format.download_pdf");
	}

	// same layout as this page (print format shipped with hrms)
	open_print(path, extra = {}) {
		const query = new URLSearchParams({ doctype: "Employee Advance", name: this.name, format: "Employee Advance Page", ...extra });
		const w = window.open(frappe.urllib.get_full_url(`${path}?${query}`));
		if (!w) frappe.msgprint(__("Please enable pop-ups"));
	}

	set_header() {
		this.page.set_title(
			this.name ? __("Employee Advance") : __("New Employee Advance"),
			null,
			true,
			this.name || ""
		);
		if (this.name) {
			this.page.set_indicator(__(this.advance.state), EAV_STATE_COLORS[this.advance.state] || "orange");
		} else {
			this.page.clear_indicator();
		}

		if (this.editing) {
			this.page.set_primary_action(__("Submit for Approval"), () => this.save(1));
			this.page.set_secondary_action(__("Save as Draft"), () => this.save(0));
		} else {
			const actions = this.ctx.transitions || [];
			const primary = actions.find((a) => !/reject/i.test(a));
			if (primary) this.page.set_primary_action(__(primary), () => this.apply_action(primary));
			actions
				.filter((a) => a !== primary)
				.forEach((a) => this.page.add_inner_button(__(a), () => this.apply_action(a)));
		}

		if (this.name && this.ctx.can_open_full_form) {
			this.page.add_menu_item(__("Open Full Form"), () =>
				frappe.set_route("Form", "Employee Advance", this.name)
			);
		}
		if (this.name) {
			this.page.add_action_icon("printer", () => this.print_doc(), "", __("Print"));
			this.page.add_menu_item(__("Print"), () => this.print_doc());
			this.page.add_menu_item(__("Download PDF"), () => this.download_pdf());
		}
		this.page.add_menu_item(__("Employee Advance List"), () =>
			frappe.set_route("List", "Employee Advance")
		);
	}

	section(title, body) {
		this.section_no += 1;
		return `
			<section class="ecv-section">
				<div class="ecv-section-title">${this.section_no}. ${title}</div>
				${body}
			</section>`;
	}

	readonly_box(label, value, help = "") {
		return `<div class="ecv-readonly">
			<div class="ecv-label">${label}</div>
			<div class="ecv-readonly-value">${value || "-"}</div>
			${help ? `<div class="ecv-help">${help}</div>` : ""}
		</div>`;
	}

	employee_html() {
		const emp = this.ctx.employee;
		const chooser =
			this.ctx.can_choose_employee && !this.name ? `<div class="ecv-employee-picker"></div>` : "";
		if (!emp) {
			return this.section(
				__("Employee Details"),
				`${chooser}<div class="text-muted">${
					this.ctx.can_choose_employee
						? __("Select an employee to request the advance for.")
						: __("No active Employee is linked to your user.")
				}</div>`
			);
		}

		const detail = (label, value) => `
			<div class="ecv-detail"><span class="ecv-detail-label">${label}</span>
			<span class="ecv-detail-value">: ${this.esc(value || "-")}</span></div>`;
		const photo = emp.image
			? `<img src="${encodeURI(emp.image)}" alt="${this.esc(emp.employee_name)}">`
			: `<div class="ecv-avatar">${frappe.get_abbr(emp.employee_name)}</div>`;
		const change_photo =
			this.ctx.can_change_photo && this.editing
				? `<button class="btn btn-default btn-xs ecv-change-photo" data-action="change-photo">
					${frappe.utils.icon("users", "xs")} ${__("Change Photo")}</button>`
				: "";

		const request = this.name
			? `<div class="ecv-request-row">
				${this.readonly_box(__("Request Date"), frappe.datetime.str_to_user(this.advance.posting_date))}
				${this.readonly_box(__("Advance Amount"), this.money(this.advance.advance_amount))}
				${this.readonly_box(__("Payment Status"), this.submitted ? __(this.advance.status) : __("Not Paid"))}
				${this.readonly_box(__("Requested By"), this.esc(this.advance.owner_name))}
			</div>`
			: "";

		return this.section(
			this.name ? __("Employee & Request Details") : __("Employee Details"),
			`${chooser}
			<div class="ecv-employee">
				<div class="ecv-photo">${photo}${change_photo}</div>
				<div class="ecv-details">
					${detail(__("Employee Name"), emp.employee_name)}
					${detail(__("Date of Joining"), frappe.datetime.str_to_user(emp.date_of_joining))}
					${detail(__("Employee Code"), emp.name)}
					${detail(__("Email ID"), emp.email)}
					${detail(__("Designation"), emp.designation)}
					${detail(__("Mobile Number"), emp.cell_number)}
					${detail(__("Department"), emp.department)}
					${detail(__("Branch"), emp.branch)}
				</div>
			</div>
			${request}`
		);
	}

	setup_employee_control() {
		const $picker = this.$wrap.find(".ecv-employee-picker");
		if (!$picker.length) return;
		const control = frappe.ui.form.make_control({
			parent: $picker,
			df: {
				fieldtype: "Link",
				options: "Employee",
				label: __("Request advance for Employee"),
				filters: { status: "Active" },
				onchange: () => {
					const value = control.get_value();
					if (value && value !== this.ctx.employee?.name) {
						const keep = this.advance;
						this.load(null, value).then(() => {
							this.advance = keep;
							this.render();
						});
					}
				},
			},
			render_input: true,
		});
		control.set_value(this.ctx.employee?.name || "");
	}

	details_html() {
		const a = this.advance;
		if (!this.editing) {
			return this.section(
				__("Advance Details"),
				`<div class="ecv-grid">
					${this.readonly_box(__("Advance Amount ({0})", [this.currency || ""]), this.money(a.advance_amount))}
					${this.readonly_box(__("Mode of Payment"), this.esc(a.mode_of_payment || "-"))}
				</div>
				<div class="ecv-field">
					${this.readonly_box(__("Purpose"), this.esc(a.purpose || "-").replace(/\n/g, "<br>"))}
				</div>`
			);
		}
		return this.section(
			__("Advance Details"),
			`<div class="ecv-help ecv-intro">${__(
				"Enter the amount you need in advance and what it is for. You settle it later through an Expense Claim."
			)}</div>
			<div class="ecv-grid">
				<div>
					<label class="ecv-label reqd">${__("Advance Amount ({0})", [this.currency || ""])}</label>
					<input class="form-control ecv-accent" type="number" min="0" step="0.01"
						data-field="advance_amount" placeholder="${__("Enter amount")}"
						value="${a.advance_amount == null ? "" : flt(a.advance_amount)}">
				</div>
			</div>
			<div class="ecv-field">
				<label class="ecv-label reqd">${__("Purpose")}</label>
				<textarea class="form-control" rows="3" data-field="purpose"
					placeholder="${__("What is the advance for?")}">${this.esc(a.purpose || "")}</textarea>
				<div class="ecv-help">${__("Purpose is mandatory")}</div>
			</div>`
		);
	}

	settlement_html() {
		if (!this.submitted) return "";
		const a = this.advance;
		const claims = this.ctx.claims || [];
		const table = claims.length
			? `<table class="ecv-table"><thead><tr>
					<th>${__("Expense Claim")}</th><th>${__("Date")}</th><th>${__("Status")}</th>
					<th class="text-right">${__("Allocated Amount")}</th>
				</tr></thead><tbody>${claims
					.map(
						(c) => `<tr>
						<td><a href="/desk/expense-claim-view/${encodeURIComponent(c.name)}">${this.esc(c.name)}</a></td>
						<td>${frappe.datetime.str_to_user(c.posting_date)}</td>
						<td>${this.esc(__(c.workflow_state || c.status || ""))}</td>
						<td class="text-right">${this.money(c.allocated_amount)}</td></tr>`
					)
					.join("")}</tbody></table>`
			: `<div class="text-muted small">${__("No expense claim has settled this advance yet.")}</div>`;
		return this.section(
			__("Payment & Settlement"),
			`<div class="ecv-grid ecv-grid-4">
				${this.readonly_box(__("Paid Amount"), this.money(a.paid_amount))}
				${this.readonly_box(__("Claimed Amount"), this.money(a.claimed_amount))}
				${this.readonly_box(__("Returned Amount"), this.money(a.return_amount))}
				${this.readonly_box(__("Balance to Settle"), this.money(a.pending_amount))}
			</div>
			<div class="ecv-subcard">
				<div class="ecv-subcard-title">${__("Expense Claims Against This Advance")}</div>
				<div class="ecv-table-wrap">${table}</div>
			</div>`
		);
	}

	attachments_html() {
		const files = [...(this.ctx.attachments || []), ...this.pending_files];
		const list = files.length
			? `<div class="ecv-files">${files
					.map(
						(f) => `<div class="ecv-file">
						${frappe.utils.icon("paperclip", "sm")}
						<a href="${encodeURI(f.file_url)}" target="_blank" rel="noopener">${this.esc(f.file_name)}</a>
						${f.file_size ? `<span class="text-muted small">${frappe.form.formatters.FileSize(f.file_size)}</span>` : ""}
						${
							this.editing && f.pending
								? `<button class="btn btn-xs btn-link" data-action="remove-file" data-file="${this.esc(
										f.name
								  )}">${frappe.utils.icon("close", "xs")}</button>`
								: ""
						}
					</div>`
					)
					.join("")}</div>`
			: this.editing
			? ""
			: `<div class="text-muted small">${__("No attachments")}</div>`;
		const upload = this.editing
			? `<div class="ecv-dropzone" data-action="upload">
					${frappe.utils.icon("upload", "lg")}
					<div><b>${__("Upload files or drag and drop")}</b></div>
					<div class="text-muted small">${__("JPG, PNG, PDF (Max. 10MB each)")}</div>
				</div>`
			: "";
		return this.section(
			__("Attachments (Supporting Documents)"),
			`${
				this.editing
					? `<div class="ecv-help ecv-intro">${__(
							"Attach quotations, estimates or other documents supporting the request (optional)"
					  )}</div>`
					: ""
			}${upload}${list}`
		);
	}

	footer_html() {
		if (!this.editing) return "";
		return `<div class="ecv-footer">
			<div class="ecv-footer-buttons">
				<button class="btn btn-default btn-md" data-action="save-draft">${__("Save as Draft")}</button>
				<button class="btn btn-primary btn-md" data-action="submit">${__("Submit for Approval")}</button>
			</div>
			<div class="text-muted small">${__(
				"Note: You can save this request as draft and submit later. Please ensure all details are correct before submission."
			)}</div>
		</div>`;
	}

	summary_html() {
		const a = this.advance;
		const line = (label, value, cls = "") =>
			`<div class="ecv-summary-line ${cls}"><span>${label}</span><span>${value}</span></div>`;
		const amounts = this.submitted
			? [
					line(__("Paid Amount"), this.money(a.paid_amount)),
					line(__("Claimed Amount"), this.money(a.claimed_amount)),
					line(__("Returned Amount"), this.money(a.return_amount)),
					line(__("Balance to Settle"), this.money(a.pending_amount), "ecv-summary-total"),
			  ].join("")
			: line(
					__("Advance Amount ({0})", [this.currency || ""]),
					`<span class="eav-summary-amount">${this.money(a.advance_amount)}</span>`,
					"ecv-summary-total"
			  );
		return `<div class="ecv-card">
			<div class="ecv-card-title">${frappe.utils.icon("file", "sm")} ${__("Request Summary")}</div>
			${line(
				__("Approval Status"),
				`<span class="indicator-pill ${EAV_STATE_COLORS[a.state] || "orange"}">${__(a.state || "Draft")}</span>`
			)}
			${this.submitted ? line(__("Advance Amount"), this.money(a.advance_amount)) : ""}
			${amounts}
		</div>`;
	}

	workflow_html() {
		const levels = this.ctx.approval_levels || [];
		const steps = levels.length
			? levels
					.map(
						(l) => `<div class="ecv-step ecv-step-${(l.status || "").toLowerCase().replace(/ /g, "-")}">
					<div class="ecv-step-dot">${l.status === "Approved" || l.status === "Paid" ? "✓" : ""}</div>
					<div class="ecv-step-body">
						<div class="ecv-step-head">
							<b>${l.level === "Payment" ? __("Payment") : __("{0} Approval", [l.level])}</b>
							<span class="indicator-pill ${EAV_LEVEL_COLORS[l.status] || "gray"}">${__(l.status)}</span>
						</div>
						<div class="text-muted small">${this.esc(l.approver || __("Not assigned"))}</div>
						${
							l.by
								? `<div class="text-muted small">${__("by {0}", [this.esc(l.by)])} · ${frappe.datetime.str_to_user(
										l.time
								  )}</div>`
								: ""
						}
					</div>
				</div>`
					)
					.join("")
			: `<div class="text-muted small">${
					this.name
						? __("No approvers are set on this advance.")
						: __("No advance approver is set on the Employee record.")
			  }</div>`;
		return `<div class="ecv-card">
			<div class="ecv-card-title">${frappe.utils.icon("users", "sm")} ${__("Approval Workflow")}</div>
			<div class="ecv-steps">${steps}</div>
		</div>`;
	}

	timeline_html() {
		const items = this.ctx.timeline || [];
		if (!items.length) return "";
		return `<div class="ecv-card">
			<div class="ecv-card-title">${frappe.utils.icon("clock", "sm")} ${__("Activity / Timeline")}</div>
			<div class="ecv-timeline">${items
				.map(
					(t) => `<div class="ecv-tl ecv-tl-${t.status}">
					<div class="ecv-tl-title">${this.esc(t.title)}</div>
					${
						t.time
							? `<div class="text-muted small">${frappe.datetime.str_to_user(t.time)}${
									t.user ? ` · ${__("by {0}", [this.esc(t.user)])}` : ""
							  }</div>`
							: ""
					}
				</div>`
				)
				.join("")}</div>
		</div>`;
	}

	// ---------- events ----------

	on_field_change(e) {
		const $el = $(e.currentTarget);
		const fieldname = $el.data("field");
		let value = $el.val();
		if ($el.attr("type") === "number") value = value === "" ? null : flt(value);
		this.advance[fieldname] = value;
		if (fieldname === "advance_amount") {
			this.$wrap.find(".eav-summary-amount").text(this.money(value));
		}
	}

	on_action(e) {
		const $btn = $(e.currentTarget);
		const action = $btn.data("action");
		if (action === "upload") this.upload_files();
		else if (action === "remove-file") {
			this.pending_files = this.pending_files.filter((f) => f.name !== $btn.data("file"));
			this.render();
		} else if (action === "change-photo") this.change_photo();
		else if (action === "save-draft") this.save(0);
		else if (action === "submit") this.save(1);
	}

	upload_files() {
		new frappe.ui.FileUploader({
			doctype: this.name ? "Employee Advance" : null,
			docname: this.name || null,
			allow_multiple: true,
			restrictions: { allowed_file_types: ["image/*", ".pdf"], max_file_size: 10 * 1024 * 1024 },
			on_success: (file) => {
				if (this.name) {
					this.ctx.attachments = [...(this.ctx.attachments || []), file];
				} else {
					this.pending_files.push(Object.assign({ pending: 1 }, file));
				}
				this.render();
			},
		});
	}

	change_photo() {
		const employee = this.ctx.employee.name;
		new frappe.ui.FileUploader({
			doctype: "Employee",
			docname: employee,
			fieldname: "image",
			allow_multiple: false,
			restrictions: { allowed_file_types: ["image/*"] },
			on_success: (file) => {
				frappe
					.call("hrms.hr.page.expense_claim_view.expense_claim_view.set_employee_photo", {
						employee,
						file_url: file.file_url,
					})
					.then(() => {
						this.ctx.employee.image = file.file_url;
						this.render();
					});
			},
		});
	}

	// ---------- saving ----------

	validate() {
		const a = this.advance;
		const missing = [];
		if (!this.ctx.employee) missing.push(__("Employee"));
		if (!(flt(a.advance_amount) > 0)) missing.push(__("Advance Amount"));
		if (!(a.purpose || "").trim()) missing.push(__("Purpose"));
		if (missing.length) {
			frappe.msgprint({
				title: __("Missing Fields"),
				indicator: "red",
				message: `<ul>${missing.map((m) => `<li>${m}</li>`).join("")}</ul>`,
			});
			return false;
		}
		return true;
	}

	save(submit) {
		if (!this.validate()) return;
		const data = {
			name: this.name,
			employee: this.ctx.employee.name,
			purpose: this.advance.purpose,
			advance_amount: this.advance.advance_amount,
			attachments: this.pending_files.map((f) => f.name),
		};
		const go = () =>
			frappe
				.call({
					method: `${EAV_API}.save_advance`,
					args: { data, submit },
					freeze: true,
					freeze_message: submit ? __("Submitting for approval...") : __("Saving..."),
				})
				.then((r) => {
					frappe.show_alert({
						message: submit ? __("Submitted for approval") : __("Saved as draft"),
						indicator: "green",
					});
					if (this.name === r.message) this.load(r.message);
					else frappe.set_route("employee-advance-view", r.message);
				});
		if (submit) {
			frappe.confirm(__("Submit this advance for approval? You cannot edit it after submission."), go);
		} else {
			go();
		}
	}

	apply_action(action) {
		const run = () =>
			frappe
				.call({
					method: `${EAV_API}.apply_advance_action`,
					args: { name: this.name, action },
					freeze: true,
				})
				.then(() => {
					frappe.show_alert({ message: __("{0} done", [__(action)]), indicator: "green" });
					this.load(this.name);
				});
		frappe.confirm(__("Are you sure you want to {0} this advance?", [__(action).toLowerCase()]), run);
	}
}
