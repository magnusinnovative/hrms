// Expense Claim page: create (Company / Personal Expense), view and approve claims.
// Routes: /desk/expense-claim-view/new and /desk/expense-claim-view/<claim name>
const ECV_API = "hrms.hr.page.expense_claim_view.expense_claim_view";
const CLAIM_TYPES = ["Company Expense", "Personal Expense"];
const STUDENT_FIELDS = [
	{ fieldname: "student_name", label: __("Student Name"), reqd: 1, placeholder: __("Enter student name") },
	{ fieldname: "student_mid", label: __("MID"), placeholder: __("Enter MID") },
	{ fieldname: "rm_name", label: __("RM Name"), reqd: 1, placeholder: __("Enter RM name") },
	{
		fieldname: "orientation_manager_name",
		label: __("Orientation Manager Name"),
		reqd: 1,
		placeholder: __("Enter orientation manager name"),
	},
	{
		fieldname: "total_fee_paid",
		label: __("Total Fee Paid"),
		reqd: 1,
		type: "number",
		placeholder: __("Enter total fee paid"),
		help: __("(0 is allowed)"),
	},
	{ fieldname: "admission_date", label: __("Admission / Registration Date"), type: "date" },
];
const STATE_COLORS = {
	Draft: "gray",
	Approved: "green",
	"Payment Completed": "blue",
	Rejected: "red",
	Cancelled: "red",
};

frappe.pages["expense-claim-view"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("Expense Claim"),
		single_column: true,
	});
	wrapper.claim_view = new ExpenseClaimView(page);
};

frappe.pages["expense-claim-view"].on_page_show = function (wrapper) {
	const name = frappe.get_route()[1];
	wrapper.claim_view?.load(name && name !== "new" ? decodeURIComponent(name) : null);
};

class ExpenseClaimView {
	constructor(page) {
		this.page = page;
		this.$wrap = $(`<div class="ecv"></div>`).appendTo(page.main);
		this.$wrap.on("click", "[data-action]", (e) => this.on_action(e));
		this.$wrap.on("input change", "[data-field]", (e) => this.on_field_change(e));
		this.$wrap.on("input change", "[data-row-field]", (e) => this.on_row_field_change(e));
	}

	// ---------- loading ----------

	load(name, employee) {
		this.name = name;
		this.page.clear_actions();
		this.page.clear_inner_toolbar();
		this.page.clear_menu();
		this.$wrap.html(`<div class="ecv-loading text-muted">${__("Loading...")}</div>`);
		return frappe
			.call(`${ECV_API}.get_claim_context`, {
				name,
				employee: employee || frappe.utils.get_query_params().employee,
			})
			.then((r) => {
				this.ctx = r.message;
				this.claim = this.ctx.claim
					? JSON.parse(JSON.stringify(this.ctx.claim))
					: { claim_type: "", expenses: [], state: "Draft" };
				this.pending_files = [];
				this.render();
			});
	}

	get editing() {
		return !!this.ctx.can_edit;
	}

	get reviewing() {
		return !!this.ctx.can_review;
	}

	get currency() {
		return this.claim.currency || this.ctx.employee?.currency;
	}

	get category() {
		return this.ctx.categories.find((c) => c.name === this.claim.expense_category);
	}

	get_category(name) {
		return this.ctx.categories.find((c) => c.name === name);
	}

	// student details are needed when the claim or any item uses such a category
	// Bills of an item: `bill_attachments` holds one file URL per line.
	bills_of(row) {
		const bills = (row.bill_attachments || "")
			.split("\n")
			.map((b) => b.trim())
			.filter(Boolean);
		if (!bills.length && row.bill_attachment) bills.push(row.bill_attachment);
		return bills;
	}

	needs_travel_details(category_name, sub_type) {
		const category = this.get_category(category_name);
		return Boolean(sub_type && category?.travel_detail_sub_types?.includes(sub_type));
	}

	bill_links(row, small = false) {
		const bills = this.bills_of(row);
		if (!bills.length) return `<span class="text-muted">-</span>`;
		return `<div class="ecv-bills ${small ? "small" : ""}">${bills
			.map(
				(url, i) => `<a href="${encodeURI(url)}" target="_blank" rel="noopener"
					title="${frappe.utils.escape_html(url.split("/").pop())}">${frappe.utils.icon(
					"paperclip",
					"xs"
				)} ${bills.length > 1 ? __("Bill {0}", [i + 1]) : __("Bill")}</a>`
			)
			.join("")}</div>`;
	}

	travel_text(row) {
		if (!row.mode_of_travel && !flt(row.distance_km)) return "";
		const parts = [row.mode_of_travel ? __(row.mode_of_travel) : "", flt(row.distance_km) ? `${flt(row.distance_km)} KM` : ""];
		return `<div class="text-muted small">${frappe.utils.escape_html(parts.filter(Boolean).join(" · "))}</div>`;
	}

	get needs_student_details() {
		const names = [this.claim.expense_category, ...(this.claim.expenses || []).map((r) => r.expense_type)];
		return names.some((n) => this.get_category(n)?.requires_student_details);
	}

	get is_company() {
		return this.claim.claim_type === "Company Expense";
	}

	// ---------- rendering ----------

	render() {
		this.set_header();
		this.section_no = 0;
		const main = [
			this.employee_html(),
			this.claim_type_html(),
			this.claim_details_html(),
			this.expenses_html(),
			this.editing ? "" : this.taxes_html(),
			this.editing ? "" : this.advances_html(),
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

	set_header() {
		const title = this.name ? __("Expense Claim") : __("New Expense Claim");
		this.page.set_title(title, null, true, this.name || "");
		if (this.name) {
			this.page.set_indicator(__(this.claim.state), STATE_COLORS[this.claim.state] || "orange");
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
				frappe.set_route("Form", "Expense Claim", this.name)
			);
		}
		this.page.add_menu_item(__("Expense Claim List"), () =>
			frappe.set_route("List", "Expense Claim")
		);
	}

	section(title, body, extra_class = "") {
		this.section_no += 1;
		return `
			<section class="ecv-section ${extra_class}">
				<div class="ecv-section-title">${this.section_no}. ${title}</div>
				${body}
			</section>`;
	}

	employee_html() {
		const emp = this.ctx.employee;
		const chooser =
			this.ctx.can_choose_employee && !this.name
				? `<div class="ecv-employee-picker"></div>`
				: "";
		if (!emp) {
			return this.section(
				__("Employee Details"),
				`${chooser}<div class="text-muted">${
					this.ctx.can_choose_employee
						? __("Select an employee to create the claim for.")
						: __("No active Employee is linked to your user.")
				}</div>`
			);
		}

		const detail = (label, value) => `
			<div class="ecv-detail"><span class="ecv-detail-label">${label}</span>
			<span class="ecv-detail-value">: ${frappe.utils.escape_html(value || "-")}</span></div>`;
		const photo = emp.image
			? `<img src="${encodeURI(emp.image)}" alt="${frappe.utils.escape_html(emp.employee_name)}">`
			: `<div class="ecv-avatar">${frappe.get_abbr(emp.employee_name)}</div>`;
		const change_photo = this.ctx.can_change_photo && this.editing
			? `<button class="btn btn-default btn-xs ecv-change-photo" data-action="change-photo">
					${frappe.utils.icon("users", "xs")} ${__("Change Photo")}</button>`
			: "";

		let request = "";
		if (this.name) {
			request = `
				<div class="ecv-request-row">
					${this.readonly_box(__("Expense Claim Date"), frappe.datetime.str_to_user(this.claim.posting_date))}
					${this.readonly_box(
						__("Expected Approval Date"),
						frappe.datetime.str_to_user(this.claim.expected_approval_date),
						__("(Auto-calculated: +3 days)")
					)}
					${this.readonly_box(__("Total Claim Amount"), this.money(this.claim.total_claimed_amount))}
					${this.readonly_box(__("Claim Type"), __(this.claim.claim_type || "-"))}
				</div>`;
		}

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

	readonly_box(label, value, help = "") {
		return `<div class="ecv-readonly">
			<div class="ecv-label">${label}</div>
			<div class="ecv-readonly-value">${value || "-"}</div>
			${help ? `<div class="ecv-help">${help}</div>` : ""}
		</div>`;
	}

	setup_employee_control() {
		const $picker = this.$wrap.find(".ecv-employee-picker");
		if (!$picker.length) return;
		const control = frappe.ui.form.make_control({
			parent: $picker,
			df: {
				fieldtype: "Link",
				options: "Employee",
				label: __("Create claim for Employee"),
				filters: { status: "Active" },
				onchange: () => {
					const value = control.get_value();
					if (value && value !== this.ctx.employee?.name) {
						const keep = this.claim;
						this.load(null, value).then(() => {
							this.claim = keep;
							this.render();
						});
					}
				},
			},
			render_input: true,
		});
		control.set_value(this.ctx.employee?.name || "");
	}

	claim_type_html() {
		if (!this.editing) return "";
		return this.section(
			__("Claim Type"),
			`<label class="ecv-label reqd">${__("Select Claim Type")}</label>
			${this.select_html("claim_type", CLAIM_TYPES, __("Select Claim Type"), "ecv-accent")}`
		);
	}

	claim_details_html() {
		if (!this.claim.claim_type) return "";
		const category = this.category;
		const categories = this.ctx.categories.filter((c) => c.claim_category === this.claim.claim_type);
		const sub_label = category?.sub_type_label || __("Sub Type");
		const has_sub = category?.sub_types?.length;

		if (!this.editing) {
			const rows = [
				[__("Expense Category"), category?.name || this.claim.expense_category],
				has_sub || this.claim.expense_sub_type ? [sub_label, this.claim.expense_sub_type] : null,
				[__("Description"), this.claim.claim_description],
			].filter(Boolean);
			let html = `<div class="ecv-grid">${rows
				.map(([l, v]) => this.readonly_box(l, frappe.utils.escape_html(v || "-")))
				.join("")}</div>`;
			if (this.claim.requires_student_details) html += this.student_html();
			return this.section(__("{0} Details", [__(this.claim.claim_type)]), html);
		}

		const title = __("{0} Details", [__(this.claim.claim_type)]);
		const intro = this.is_company
			? ""
			: `<div class="ecv-help ecv-intro">${__("Select expense category for your personal expenses.")}</div>`;
		const no_categories = categories.length
			? ""
			: `<div class="ecv-warning">${__(
					"No Expense Claim Type is set up for {0}. Set Claim Category on Expense Claim Type.",
					[__(this.claim.claim_type)]
			  )}</div>`;

		return this.section(
			title,
			`${intro}${no_categories}
			<div class="ecv-grid">
				<div>
					<label class="ecv-label reqd">${__("Expense Category")}</label>
					${this.select_html(
						"expense_category",
						categories.map((c) => c.name),
						__("Select Expense Category")
					)}
				</div>
				${
					has_sub
						? `<div>
							<label class="ecv-label reqd">${__(sub_label)}</label>
							${this.select_html("expense_sub_type", category.sub_types, __("Select {0}", [__(sub_label)]))}
						</div>`
						: ""
				}
			</div>
			${this.needs_student_details ? this.student_html() : ""}
			<div class="ecv-field">
				<label class="ecv-label reqd">${__("Description")}</label>
				<textarea class="form-control" rows="3" data-field="claim_description"
					placeholder="${__("Enter description")}">${frappe.utils.escape_html(
				this.claim.claim_description || ""
			)}</textarea>
				<div class="ecv-help">${__("Description is mandatory")}</div>
			</div>`
		);
	}

	student_html() {
		const value = (f) => this.claim[f.fieldname] ?? "";
		const fields = STUDENT_FIELDS.map((f) => {
			if (!this.editing) {
				const v =
					f.type === "number"
						? this.money(value(f))
						: f.type === "date"
						? frappe.datetime.str_to_user(value(f))
						: frappe.utils.escape_html(value(f));
				return this.readonly_box(f.label, v || "-");
			}
			return `<div>
				<label class="ecv-label ${f.reqd ? "reqd" : ""}">${f.label}</label>
				<input class="form-control" type="${f.type || "text"}" data-field="${f.fieldname}"
					${f.type === "number" ? 'min="0" step="0.01"' : ""}
					placeholder="${f.placeholder || ""}" value="${frappe.utils.escape_html(String(value(f)))}">
				${f.help ? `<div class="ecv-help ecv-help-accent">${f.help}</div>` : ""}
			</div>`;
		}).join("");
		const reason = this.editing
			? `<div class="ecv-field">
				<label class="ecv-label reqd">${__("Reason for Cancellation")}</label>
				<textarea class="form-control" rows="2" maxlength="500" data-field="reason_for_cancellation"
					placeholder="${__("Enter reason for cancellation")}">${frappe.utils.escape_html(
					this.claim.reason_for_cancellation || ""
			  )}</textarea>
				<div class="ecv-help text-right"><span class="ecv-count">${
					(this.claim.reason_for_cancellation || "").length
				}</span> / 500</div>
			</div>`
			: this.readonly_box(
					__("Reason for Cancellation"),
					frappe.utils.escape_html(this.claim.reason_for_cancellation || "-")
			  );
		return `<div class="ecv-subcard">
			<div class="ecv-subcard-title">${__("Student Details")}</div>
			<div class="ecv-grid ecv-grid-3">${fields}</div>
			${reason}
		</div>`;
	}

	select_html(fieldname, options, placeholder, extra_class = "") {
		const current = this.claim[fieldname] || "";
		return `<select class="form-control ${extra_class}" data-field="${fieldname}">
			<option value="">${placeholder}</option>
			${options
				.map(
					(o) =>
						`<option value="${frappe.utils.escape_html(o)}" ${o === current ? "selected" : ""}>${__(
							o
						)}</option>`
				)
				.join("")}
		</select>`;
	}

	expense_columns() {
		const cols = [{ key: "idx", label: "#" }, { key: "expense_date", label: __("Expense Date") }];

		if (!this.editing) {
			// compact read-only / approval layout: leave room for Approved Amount and Remark
			cols.push({ key: "category", label: __("Expense Category") });
			cols.push({ key: "description_bill", label: __("Description") });
			if (this.is_company) cols.push({ key: "payment", label: __("Payment To") });
			cols.push({ key: "amount", label: __("Amount ({0})", [this.currency || ""]), num: 1 });
			cols.push({ key: "approval", label: __("Approved / Remark") });
			cols.push({ key: "row_status", label: __("Status") });
			return cols;
		}

		cols.push({ key: "category", label: __("Expense Category") });
		cols.push({ key: "description", label: __("Description") });
		if (this.is_company) {
			cols.push({ key: "payment_to", label: __("Payment To") });
			cols.push({ key: "payment_mode", label: __("Cash or Bank") });
		}
		cols.push({ key: "amount", label: __("Amount ({0})", [this.currency || ""]), num: 1 });
		cols.push({ key: "bill_attachment", label: __("Bills") });
		cols.push({ key: "action", label: __("Action") });
		return cols;
	}

	expense_cell(row, col, idx) {
		const esc = (v) => frappe.utils.escape_html(v || "");
		switch (col.key) {
			case "idx":
				return idx + 1;
			case "expense_date":
				return frappe.datetime.str_to_user(row.expense_date);
			case "expense_type":
				return esc(row.expense_type || this.claim.expense_category);
			case "description":
				return `<div class="ecv-desc">${esc(frappe.utils.html2text(row.description || ""))}</div>`;
			case "category":
				return `${esc(row.expense_type || this.claim.expense_category)}${
					row.expense_sub_type ? `<div class="text-muted small">${esc(row.expense_sub_type)}</div>` : ""
				}${this.travel_text(row)}`;
			case "description_bill":
				return `<div class="ecv-desc">${esc(frappe.utils.html2text(row.description || ""))}</div>${
					this.bills_of(row).length ? this.bill_links(row, true) : ""
				}`;
			case "payment":
				return `${esc(row.payment_to) || "-"}${
					row.payment_mode ? `<div class="text-muted small">${__(row.payment_mode)}</div>` : ""
				}`;
			case "amount":
				return this.money(row.amount);
			case "bill_attachment":
				return this.bill_links(row);
			case "approval":
				return `<div class="ecv-approval">${this.expense_cell(row, { key: "sanctioned_amount" }, idx)}${
					this.reviewing
						? this.expense_cell(row, { key: "approver_remark" }, idx)
						: row.approver_remark
						? `<div class="text-muted small">${esc(row.approver_remark)}</div>`
						: ""
				}</div>`;
			case "sanctioned_amount":
				return this.reviewing
					? `<input class="form-control input-xs ecv-num" type="number" min="0" step="0.01"
						max="${row.amount}" data-row-field="sanctioned_amount" data-idx="${idx}"
						value="${flt(row.sanctioned_amount)}">`
					: this.money(row.sanctioned_amount);
			case "approver_remark":
				return this.reviewing
					? `<input class="form-control input-xs" data-row-field="approver_remark" data-idx="${idx}"
						placeholder="${__("Remark")}" value="${esc(row.approver_remark)}">`
					: esc(row.approver_remark) || `<span class="text-muted">-</span>`;
			case "row_status":
				return this.row_status(row);
			case "action":
				return `<div class="ecv-row-actions">
					<button class="btn btn-xs btn-default" data-action="edit-row" data-idx="${idx}"
						title="${__("Edit")}">${frappe.utils.icon("edit", "xs")}</button>
					<button class="btn btn-xs btn-default" data-action="delete-row" data-idx="${idx}"
						title="${__("Delete")}">${frappe.utils.icon("delete", "xs")}</button>
				</div>`;
			default:
				return esc(row[col.key]);
		}
	}

	row_status(row) {
		if (this.claim.state === "Rejected") {
			return `<span class="indicator-pill red">${__("Rejected")}</span>`;
		}
		if (!["Approved", "Payment Completed"].includes(this.claim.state)) {
			return `<span class="indicator-pill orange">${__("Pending")}</span>`;
		}
		const sanctioned = flt(row.sanctioned_amount);
		if (sanctioned <= 0) return `<span class="indicator-pill red">${__("Rejected")}</span>`;
		if (sanctioned < flt(row.amount))
			return `<span class="indicator-pill orange">${__("Partial")}</span>`;
		return `<span class="indicator-pill green">${__("Approved")}</span>`;
	}

	expenses_html() {
		if (!this.claim.claim_type && this.editing) return "";
		const cols = this.expense_columns();
		const rows = this.claim.expenses || [];
		const body = rows.length
			? rows
					.map(
						(row, idx) =>
							`<tr>${cols
								.map((c) => `<td class="${c.num ? "text-right" : ""}">${this.expense_cell(row, c, idx)}</td>`)
								.join("")}</tr>`
					)
					.join("")
			: `<tr><td colspan="${cols.length}">
				<div class="ecv-empty">
					${frappe.utils.icon("file", "lg")}
					<div>${__("No expense items added")}</div>
					<div class="text-muted small">${__('Click "Add Expense Item" to add your expenses')}</div>
				</div></td></tr>`;
		const total = rows.reduce((s, r) => s + flt(r.amount), 0);
		const approved = rows.reduce((s, r) => s + flt(r.sanctioned_amount), 0);
		const totals = rows.length
			? `<div class="ecv-table-total">
					<span>${__("Total Items")}: <b>${rows.length}</b></span>
					<span>${__("Total Claim Amount")}: <b class="ecv-total-claim">${this.money(total)}</b></span>
					${
						!this.editing && this.name
							? `<span>${__("Total Approved Amount")}: <b class="ecv-total-approved">${this.money(
									approved
							  )}</b></span>`
							: ""
					}
				</div>`
			: "";
		const add = this.editing
			? `<button class="btn btn-default ecv-add-row" data-action="add-row">
					${frappe.utils.icon("add", "sm")} ${__("Add Expense Item")}</button>`
			: "";
		return this.section(
			this.name && !this.editing ? __("Expense Details") : __("Expense Items"),
			`<div class="ecv-table-wrap">
				<table class="ecv-table">
					<thead><tr>${cols
						.map((c) => `<th class="${c.num ? "text-right" : ""}">${c.label}</th>`)
						.join("")}</tr></thead>
					<tbody>${body}</tbody>
				</table>
				${totals}${add}
			</div>`
		);
	}

	taxes_html() {
		const rows = this.claim.taxes || [];
		const body = rows.length
			? `<table class="ecv-table"><thead><tr><th>${__("Account")}</th><th>${__(
					"Description"
			  )}</th><th class="text-right">${__("Rate")}</th><th class="text-right">${__(
					"Amount"
			  )}</th></tr></thead><tbody>${rows
					.map(
						(r) => `<tr><td>${frappe.utils.escape_html(r.account_head)}</td>
						<td>${frappe.utils.escape_html(r.description || "")}</td>
						<td class="text-right">${flt(r.rate)}%</td>
						<td class="text-right">${this.money(r.tax_amount)}</td></tr>`
					)
					.join("")}</tbody></table>`
			: `<div class="text-muted small">${__("No taxes or charges")}</div>`;
		return this.collapsible(__("Taxes & Charges"), body, rows.length);
	}

	advances_html() {
		const rows = this.claim.advances || [];
		const body = rows.length
			? `<table class="ecv-table"><thead><tr><th>${__("Employee Advance")}</th><th>${__(
					"Posting Date"
			  )}</th><th class="text-right">${__("Advance Paid")}</th><th class="text-right">${__(
					"Allocated Amount"
			  )}</th></tr></thead><tbody>${rows
					.map(
						(r) => `<tr><td><a href="/desk/employee-advance/${encodeURIComponent(
							r.employee_advance
						)}">${frappe.utils.escape_html(r.employee_advance)}</a></td>
						<td>${frappe.datetime.str_to_user(r.posting_date)}</td>
						<td class="text-right">${this.money(r.advance_paid)}</td>
						<td class="text-right">${this.money(r.allocated_amount)}</td></tr>`
					)
					.join("")}</tbody></table>`
			: `<div class="text-muted small">${__("No advance payments allocated")}</div>`;
		return this.collapsible(__("Advance Payments"), body, rows.length);
	}

	collapsible(title, body, count) {
		this.section_no += 1;
		return `<details class="ecv-section ecv-collapsible" ${count ? "open" : ""}>
			<summary class="ecv-section-title">${this.section_no}. ${title}
				${count ? `<span class="ecv-count-pill">${count}</span>` : ""}</summary>
			<div class="ecv-collapsible-body">${body}</div>
		</details>`;
	}

	attachments_html() {
		if (!this.claim.claim_type && this.editing) return "";
		const files = [...(this.ctx.attachments || []), ...this.pending_files];
		const list = files.length
			? `<div class="ecv-files">${files
					.map(
						(f) => `<div class="ecv-file">
						${frappe.utils.icon("paperclip", "sm")}
						<a href="${encodeURI(f.file_url)}" target="_blank" rel="noopener">${frappe.utils.escape_html(
							f.file_name
						)}</a>
						${f.file_size ? `<span class="text-muted small">${frappe.form.formatters.FileSize(f.file_size)}</span>` : ""}
						${
							this.editing && f.pending
								? `<button class="btn btn-xs btn-link" data-action="remove-file" data-file="${f.name}">${frappe.utils.icon(
										"close",
										"xs"
								  )}</button>`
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
							"Upload invoices, bills or other documents (Required for each expense item)"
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
				"Note: You can save this claim as draft and submit later. Please ensure all details are correct before submission."
			)}</div>
		</div>`;
	}

	summary_html() {
		const c = this.claim;
		const rows = c.expenses || [];
		const claimed = this.name && !this.editing ? flt(c.total_claimed_amount) : rows.reduce((s, r) => s + flt(r.amount), 0);
		const tax = flt(c.total_taxes_and_charges);
		const approved = this.name && !this.editing ? flt(c.total_sanctioned_amount) : null;
		const advance = flt(c.total_advance_amount);
		const total = this.name && !this.editing ? flt(c.grand_total) : claimed;
		const line = (label, value, cls = "") =>
			`<div class="ecv-summary-line ${cls}"><span>${label}</span><span>${value}</span></div>`;
		return `<div class="ecv-card">
			<div class="ecv-card-title">${frappe.utils.icon("file", "sm")} ${__("Request Summary")}</div>
			${line(
				__("Approval Status"),
				`<span class="indicator-pill ${STATE_COLORS[c.state] || "orange"}">${__(c.state || "Draft")}</span>`
			)}
			${line(__("Total Expenses"), this.money(claimed))}
			${line(__("Total Tax"), this.money(tax))}
			${approved !== null ? line(__("Approved Amount"), this.money(approved)) : ""}
			${advance ? line(__("Advance Allocated"), "- " + this.money(advance)) : ""}
			${line(__("Total Amount ({0})", [this.currency || ""]), this.money(total), "ecv-summary-total")}
		</div>`;
	}

	workflow_html() {
		const levels = this.ctx.approval_levels || [];
		const pill = {
			Approved: "green",
			Paid: "blue",
			Pending: "orange",
			Rejected: "red",
			"Not Required": "gray",
			Waiting: "gray",
			"Not Started": "gray",
		};
		const steps = levels.length
			? levels
					.map(
						(l) => `<div class="ecv-step ecv-step-${(l.status || "").toLowerCase().replace(/ /g, "-")}">
					<div class="ecv-step-dot">${l.status === "Approved" || l.status === "Paid" ? "✓" : ""}</div>
					<div class="ecv-step-body">
						<div class="ecv-step-head">
							<b>${l.level === "Payment" ? __("Payment") : __("{0} Approval", [l.level])}</b>
							<span class="indicator-pill ${pill[l.status] || "gray"}">${__(l.status)}</span>
						</div>
						<div class="text-muted small">${frappe.utils.escape_html(l.approver || __("Not assigned"))}</div>
						${
							l.by
								? `<div class="text-muted small">${__("by {0}", [
										frappe.utils.escape_html(l.by),
								  ])} · ${frappe.datetime.str_to_user(l.time)}</div>`
								: ""
						}
					</div>
				</div>`
					)
					.join("")
			: `<div class="text-muted small">${
					this.name
						? __("No approvers are set on this claim.")
						: __("No expense approvers are set on the Employee record.")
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
					<div class="ecv-tl-title">${frappe.utils.escape_html(t.title)}</div>
					${
						t.time
							? `<div class="text-muted small">${frappe.datetime.str_to_user(t.time)}${
									t.user ? ` · ${__("by {0}", [frappe.utils.escape_html(t.user)])}` : ""
							  }</div>`
							: ""
					}
				</div>`
				)
				.join("")}</div>
		</div>`;
	}

	money(value) {
		return format_currency(flt(value), this.currency);
	}

	// ---------- events ----------

	on_field_change(e) {
		const $el = $(e.currentTarget);
		const fieldname = $el.data("field");
		let value = $el.val();
		if ($el.attr("type") === "number") value = value === "" ? null : flt(value);
		this.claim[fieldname] = value;

		if (fieldname === "reason_for_cancellation") {
			$el.closest(".ecv-field").find(".ecv-count").text((value || "").length);
		}
		if (e.type !== "change") return;
		if (fieldname === "claim_type") {
			this.claim.expense_category = "";
			this.claim.expense_sub_type = "";
			this.render();
		} else if (fieldname === "expense_category") {
			this.claim.expense_sub_type = "";
			this.render();
		} else if (fieldname === "expense_sub_type") {
			(this.claim.expenses || []).forEach((r) => {
				if (r.expense_type === this.claim.expense_category && !r.expense_sub_type)
					r.expense_sub_type = value;
			});
			this.render();
		}
	}

	on_row_field_change(e) {
		const $el = $(e.currentTarget);
		const row = this.claim.expenses[$el.data("idx")];
		const fieldname = $el.data("row-field");
		if (fieldname === "sanctioned_amount") {
			let value = flt($el.val());
			if (value > flt(row.amount)) {
				value = flt(row.amount);
				if (e.type === "change") $el.val(value);
			}
			row.sanctioned_amount = value;
			const approved = this.claim.expenses.reduce((s, r) => s + flt(r.sanctioned_amount), 0);
			this.$wrap.find(".ecv-total-approved").text(this.money(approved));
		} else {
			row[fieldname] = $el.val();
		}
	}

	on_action(e) {
		const $btn = $(e.currentTarget);
		const action = $btn.data("action");
		const idx = $btn.data("idx");
		if (action === "add-row") this.edit_row();
		else if (action === "edit-row") this.edit_row(idx);
		else if (action === "delete-row") {
			this.claim.expenses.splice(idx, 1);
			this.render();
		} else if (action === "upload") this.upload_files();
		else if (action === "remove-file") {
			this.pending_files = this.pending_files.filter((f) => f.name !== $btn.data("file"));
			this.render();
		} else if (action === "change-photo") this.change_photo();
		else if (action === "save-draft") this.save(0);
		else if (action === "submit") this.save(1);
	}

	edit_row(idx) {
		if (!this.claim.expense_category) {
			frappe.msgprint(__("Select the Expense Category first"));
			return;
		}
		const row = idx === undefined ? {} : this.claim.expenses[idx];
		const row_category = row.expense_type || this.claim.expense_category;
		const category = this.get_category(row_category);
		const categories = this.ctx.categories
			.filter((c) => c.claim_category === this.claim.claim_type)
			.map((c) => c.name);
		let dialog;
		const fields = [
			{
				fieldname: "expense_type",
				fieldtype: "Select",
				label: __("Expense Category"),
				options: categories,
				reqd: 1,
				default: row_category,
				onchange: () => {
					if (!dialog) return;
					const selected = this.get_category(dialog.get_value("expense_type"));
					const sub_types = selected?.sub_types || [];
					dialog.set_df_property("expense_sub_type", "label", __(selected?.sub_type_label || "Sub Type"));
					dialog.set_df_property("expense_sub_type", "options", ["", ...sub_types]);
					dialog.set_df_property("expense_sub_type", "hidden", sub_types.length ? 0 : 1);
					dialog.set_df_property("expense_sub_type", "reqd", sub_types.length ? 1 : 0);
					if (!sub_types.includes(dialog.get_value("expense_sub_type")))
						dialog.set_value("expense_sub_type", "");
					toggle_travel();
				},
			},
			{
				fieldname: "expense_date",
				fieldtype: "Date",
				label: __("Expense Date"),
				reqd: 1,
				default: row.expense_date || frappe.datetime.get_today(),
			},
		];
		const sub_types = category?.sub_types || [];
		fields.push({
			fieldname: "expense_sub_type",
			fieldtype: "Select",
			label: __(category?.sub_type_label || "Sub Type"),
			options: ["", ...sub_types],
			reqd: sub_types.length ? 1 : 0,
			hidden: sub_types.length ? 0 : 1,
			default:
				row.expense_sub_type ||
				(row_category === this.claim.expense_category ? this.claim.expense_sub_type : ""),
			onchange: () => dialog && toggle_travel(),
		});
		const show_travel = this.needs_travel_details(
			row_category,
			row.expense_sub_type ||
				(row_category === this.claim.expense_category ? this.claim.expense_sub_type : "")
		);
		fields.push({
			fieldname: "mode_of_travel",
			fieldtype: "Select",
			label: __("Mode of Travel"),
			options: ["", "Bike", "Car", "Other"],
			hidden: show_travel ? 0 : 1,
			reqd: show_travel ? 1 : 0,
			default: row.mode_of_travel,
		});
		fields.push({ fieldname: "col1", fieldtype: "Column Break" });
		fields.push({
			fieldname: "amount",
			fieldtype: "Currency",
			label: __("Amount ({0})", [this.currency || ""]),
			options: this.currency,
			reqd: 1,
			default: row.amount,
		});
		fields.push({
			fieldname: "distance_km",
			fieldtype: "Float",
			label: __("KM Travelled"),
			precision: 2,
			hidden: show_travel ? 0 : 1,
			reqd: show_travel ? 1 : 0,
			default: row.distance_km,
		});
		if (this.is_company) {
			fields.push({ fieldname: "sec1", fieldtype: "Section Break" });
			fields.push({
				fieldname: "payment_to",
				fieldtype: "Data",
				label: __("Payment To"),
				reqd: 1,
				default: row.payment_to,
			});
			fields.push({ fieldname: "col2", fieldtype: "Column Break" });
			fields.push({
				fieldname: "payment_mode",
				fieldtype: "Select",
				label: __("Cash or Bank"),
				options: ["", "Cash", "Bank"],
				reqd: 1,
				default: row.payment_mode,
			});
		}
		fields.push({ fieldname: "sec2", fieldtype: "Section Break" });
		fields.push({
			fieldname: "description",
			fieldtype: "Small Text",
			label: __("Description"),
			reqd: 1,
			default: frappe.utils.html2text(row.description || ""),
		});
		fields.push({ fieldname: "bills_html", fieldtype: "HTML" });

		let bills = this.bills_of(row);
		const toggle_travel = () => {
			const show = this.needs_travel_details(
				dialog.get_value("expense_type"),
				dialog.get_value("expense_sub_type")
			);
			["mode_of_travel", "distance_km"].forEach((f) => {
				dialog.set_df_property(f, "hidden", show ? 0 : 1);
				dialog.set_df_property(f, "reqd", show ? 1 : 0);
			});
		};
		const render_bills = () => {
			const $wrap = dialog.fields_dict.bills_html.$wrapper;
			$wrap.html(`
				<div class="ecv-bill-box">
					<label class="control-label reqd">${__("Bills / Receipts")}</label>
					<div class="ecv-bill-list">
						${
							bills.length
								? bills
										.map(
											(url, i) => `<div class="ecv-bill-item">
												<a href="${encodeURI(url)}" target="_blank" rel="noopener">${frappe.utils.icon(
													"paperclip",
													"xs"
												)} ${frappe.utils.escape_html(decodeURIComponent(url.split("/").pop()))}</a>
												<button class="btn btn-xs btn-default" data-remove-bill="${i}"
													title="${__("Remove")}">${frappe.utils.icon("close", "xs")}</button>
											</div>`
										)
										.join("")
								: `<div class="text-muted small">${__("No bills attached yet")}</div>`
						}
					</div>
					<button class="btn btn-xs btn-default" data-add-bill>
						${frappe.utils.icon("upload", "xs")} ${__("Add Bills")}
					</button>
					<div class="text-muted small mt-1">${__("You can attach more than one bill (images or PDF).")}</div>
				</div>`);
			$wrap.find("[data-remove-bill]").on("click", (e) => {
				e.preventDefault();
				bills.splice(cint($(e.currentTarget).attr("data-remove-bill")), 1);
				render_bills();
			});
			$wrap.find("[data-add-bill]").on("click", (e) => {
				e.preventDefault();
				new frappe.ui.FileUploader({
					allow_multiple: true,
					make_attachments_public: false,
					restrictions: {
						allowed_file_types: ["image/*", ".pdf"],
						max_file_size: 10 * 1024 * 1024,
					},
					on_success: (file) => {
						if (file?.file_url && !bills.includes(file.file_url)) bills.push(file.file_url);
						render_bills();
					},
				});
			});
		};

		dialog = new frappe.ui.Dialog({
			title: idx === undefined ? __("Add Expense Item") : __("Edit Expense Item"),
			fields,
			size: "large",
			primary_action_label: idx === undefined ? __("Add") : __("Update"),
			primary_action: (values) => {
				if (flt(values.amount) <= 0) {
					frappe.msgprint(__("Amount must be greater than zero"));
					return;
				}
				const travel = this.needs_travel_details(values.expense_type, values.expense_sub_type);
				if (travel && flt(values.distance_km) <= 0) {
					frappe.msgprint(__("KM Travelled must be greater than zero"));
					return;
				}
				if (!bills.length) {
					frappe.msgprint(__("Attach at least one bill / receipt"));
					return;
				}
				delete values.bills_html;
				const updated = Object.assign({}, row, values, {
					expense_sub_type: values.expense_sub_type || "",
					mode_of_travel: travel ? values.mode_of_travel : "",
					distance_km: travel ? flt(values.distance_km) : 0,
					bill_attachments: bills.join("\n"),
					bill_attachment: bills[0],
					sanctioned_amount: values.amount,
				});
				if (idx === undefined) this.claim.expenses.push(updated);
				else this.claim.expenses[idx] = updated;
				dialog.hide();
				this.render();
			},
		});
		dialog.show();
		render_bills();
	}

	upload_files() {
		new frappe.ui.FileUploader({
			doctype: this.name ? "Expense Claim" : null,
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
					.call(`${ECV_API}.set_employee_photo`, { employee, file_url: file.file_url })
					.then(() => {
						this.ctx.employee.image = file.file_url;
						this.render();
					});
			},
		});
	}

	// ---------- saving ----------

	validate(submit) {
		const c = this.claim;
		const missing = [];
		if (!this.ctx.employee) missing.push(__("Employee"));
		if (!c.claim_type) missing.push(__("Claim Type"));
		if (!c.expense_category) missing.push(__("Expense Category"));
		const category = this.category;
		if (category?.sub_types?.length && !c.expense_sub_type)
			missing.push(__(category.sub_type_label || "Sub Type"));
		(c.expenses || []).forEach((r, i) => {
			const rc = this.get_category(r.expense_type);
			if (rc?.sub_types?.length && !r.expense_sub_type)
				missing.push(__("Row {0}: {1}", [i + 1, __(rc.sub_type_label || "Sub Type")]));
			if (this.needs_travel_details(r.expense_type, r.expense_sub_type)) {
				if (!r.mode_of_travel) missing.push(__("Row {0}: {1}", [i + 1, __("Mode of Travel")]));
				if (flt(r.distance_km) <= 0) missing.push(__("Row {0}: {1}", [i + 1, __("KM Travelled")]));
			}
			if (!this.bills_of(r).length) missing.push(__("Row {0}: {1}", [i + 1, __("Bill / Receipt")]));
		});
		if (this.needs_student_details) {
			STUDENT_FIELDS.filter((f) => f.reqd).forEach((f) => {
				const v = c[f.fieldname];
				if (v === null || v === undefined || v === "") missing.push(f.label);
			});
			if (!(c.reason_for_cancellation || "").trim()) missing.push(__("Reason for Cancellation"));
		}
		if (!(c.claim_description || "").trim()) missing.push(__("Description"));
		if (!(c.expenses || []).length) missing.push(__("At least one Expense Item"));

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
		if (!this.validate(submit)) return;
		const c = this.claim;
		const data = {
			name: this.name,
			employee: this.ctx.employee.name,
			claim_type: c.claim_type,
			expense_category: c.expense_category,
			expense_sub_type: c.expense_sub_type,
			claim_description: c.claim_description,
			student_name: c.student_name,
			student_mid: c.student_mid,
			rm_name: c.rm_name,
			orientation_manager_name: c.orientation_manager_name,
			total_fee_paid: c.total_fee_paid,
			admission_date: c.admission_date,
			reason_for_cancellation: c.reason_for_cancellation,
			expenses: c.expenses,
			attachments: this.pending_files.map((f) => f.name),
		};
		const go = () =>
			frappe
				.call({
					method: `${ECV_API}.save_claim`,
					args: { data, submit },
					freeze: true,
					freeze_message: submit ? __("Submitting for approval...") : __("Saving..."),
				})
				.then((r) => {
					frappe.show_alert({
						message: submit ? __("Submitted for approval") : __("Saved as draft"),
						indicator: "green",
					});
					this.after_save(r.message);
				});
		if (submit) {
			frappe.confirm(__("Submit this claim for approval? You cannot edit it after submission."), go);
		} else {
			go();
		}
	}

	after_save(name) {
		if (this.name === name) {
			this.load(name);
		} else {
			frappe.set_route("expense-claim-view", name);
		}
	}

	apply_action(action) {
		const rows = this.reviewing
			? this.claim.expenses.map((r) => ({
					name: r.name,
					sanctioned_amount: r.sanctioned_amount,
					approver_remark: r.approver_remark,
			  }))
			: [];
		const run = () =>
			frappe
				.call({
					method: `${ECV_API}.apply_claim_action`,
					args: { name: this.name, action, rows },
					freeze: true,
				})
				.then(() => {
					frappe.show_alert({ message: __("{0} done", [__(action)]), indicator: "green" });
					this.load(this.name);
				});
		frappe.confirm(__("Are you sure you want to {0} this claim?", [__(action).toLowerCase()]), run);
	}
}
