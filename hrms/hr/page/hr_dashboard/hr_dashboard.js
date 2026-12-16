// HR Dashboard: one page, two tabs sharing the same filters.
// Routes: /desk/hr-dashboard/attendance and /desk/hr-dashboard/expenses
frappe.pages["hr-dashboard"].on_page_load = function (wrapper) {
	const page = frappe.ui.make_app_page({
		parent: wrapper,
		title: __("HR Dashboard"),
		single_column: true,
	});
	wrapper.hr_dashboard = new HRDashboard(page);
};

frappe.pages["hr-dashboard"].on_page_show = function (wrapper) {
	// tab from /desk/hr-dashboard/<tab> or ?tab=<tab> (sidebar links)
	const requested = frappe.get_route()[1] || frappe.utils.get_query_params().tab;
	const tab = requested === "expenses" ? "expenses" : "attendance";
	wrapper.hr_dashboard?.show_tab(tab);
};

// Categorical slots in fixed (CVD-validated) order; "Not Marked" is neutral gray (no data).
const STATUS_SERIES = [
	{ key: "Present", label: __("Present"), light: "#257de0", dark: "#338ced" },
	{ key: "Work From Home", label: __("Work From Home"), light: "#f47230", dark: "#e76624" },
	{ key: "Half Day", label: __("Half Day"), light: "#00b894", dark: "#00a888" },
	{ key: "On Leave", label: __("On Leave"), light: "#f2a600", dark: "#d28e05" },
	{ key: "Absent", label: __("Absent"), light: "#ee7fac", dark: "#e24d8b" },
	{ key: "Not Marked", label: __("Not Marked"), light: "#b3b3b3", dark: "#5c5c5c" },
];
const EXCEPTION_SERIES = [
	{ key: "late_entry", label: __("Late Entries"), light: "#6a4ce2", dark: "#9887ef" },
	{ key: "early_exit", label: __("Early Exits"), light: "#ec4647", dark: "#eb6263" },
];

const EXPENSE_SERIES = [
	{ key: "claimed", label: __("Claimed"), light: "#257de0", dark: "#338ced" },
	{ key: "approved", label: __("Approved"), light: "#f47230", dark: "#e76624" },
];

class HRDashboard {
	constructor(page) {
		this.page = page;
		this.tab = "attendance";
		this.sort = { field: "attendance_percent", asc: true };
		this.exp_sort = { field: "claimed", asc: false };
		this.search = "";
		this.exp_search = "";
		this.make_filters();
		this.make_tabs();
		this.make_layout();
		this.make_expense_layout();
		this.page.set_primary_action(__("Refresh"), () => this.refresh(), "refresh");
		this.page.add_menu_item(__("Monthly Attendance Sheet"), () =>
			frappe.set_route("query-report", "Monthly Attendance Sheet"),
		);
		this.page.add_menu_item(__("Employee Checkin Report"), () => {
			// open the punch in / punch out report with the dashboard's filters
			const f = this.get_filters();
			frappe.route_options = Object.fromEntries(
				["from_date", "to_date", "company", "employee", "department", "branch"]
					.filter((key) => f[key])
					.map((key) => [key, f[key]]),
			);
			frappe.set_route("query-report", "Employee Checkin Report");
		});
		this.page.add_menu_item(__("Expense Claims"), () => frappe.set_route("List", "Expense Claim"));
		this.page.add_menu_item(__("Employee Advances"), () => frappe.set_route("List", "Employee Advance"));

		$(this.page.main).on("click", "[data-route]", (e) => {
			const { doctype, filters, report } = JSON.parse(
				decodeURIComponent($(e.currentTarget).attr("data-route")),
			);
			frappe.route_options = filters;
			if (report) frappe.set_route("query-report", report);
			else frappe.set_route("List", doctype);
		});

		// re-color the charts when the desk theme is switched
		new MutationObserver(() => this.render_current()).observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["data-theme"],
		});
	}

	make_filters() {
		const on_change = () => this.refresh();
		const link = (fieldname, label, options) =>
			this.page.add_field({ fieldname, label, fieldtype: "Link", options, change: on_change });

		this.period = this.page.add_field({
			fieldname: "period",
			label: __("Period"),
			fieldtype: "Select",
			options: [
				{ value: "this_month", label: __("This Month") },
				{ value: "last_month", label: __("Last Month") },
				{ value: "this_week", label: __("This Week") },
				{ value: "last_7_days", label: __("Last 7 Days") },
				{ value: "last_30_days", label: __("Last 30 Days") },
				{ value: "this_year", label: __("This Year") },
				{ value: "custom", label: __("Custom Range") },
			],
			default: "this_month",
			change: () => this.apply_period(),
		});
		this.filters = {
			company: this.page.add_field({
				fieldname: "company",
				label: __("Company"),
				fieldtype: "Link",
				options: "Company",
				default: frappe.defaults.get_user_default("Company"),
				change: on_change,
			}),
			from_date: this.page.add_field({
				fieldname: "from_date",
				label: __("From Date"),
				fieldtype: "Date",
				default: moment().startOf("month").format("YYYY-MM-DD"),
				reqd: 1,
				change: () => this.on_date_change(),
			}),
			to_date: this.page.add_field({
				fieldname: "to_date",
				label: __("To Date"),
				fieldtype: "Date",
				default: frappe.datetime.get_today(),
				reqd: 1,
				change: () => this.on_date_change(),
			}),
			branch: link("branch", __("Branch"), "Branch"),
			department: link("department", __("Department"), "Department"),
			designation: link("designation", __("Designation"), "Designation"),
			employment_type: link("employment_type", __("Employment Type"), "Employment Type"),
			employee: link("employee", __("Employee"), "Employee"),
		};
	}

	apply_period() {
		const fmt = (m) => m.format("YYYY-MM-DD");
		const now = moment();
		const ranges = {
			this_month: [fmt(moment().startOf("month")), fmt(now)],
			last_month: [
				fmt(moment().subtract(1, "month").startOf("month")),
				fmt(moment().subtract(1, "month").endOf("month")),
			],
			this_week: [fmt(moment().startOf("week")), fmt(now)],
			last_7_days: [fmt(moment().subtract(6, "days")), fmt(now)],
			last_30_days: [fmt(moment().subtract(29, "days")), fmt(now)],
			this_year: [fmt(moment().startOf("year")), fmt(now)],
		};
		const range = ranges[this.period.get_value()];
		if (!range) return;

		this.setting_period = true;
		this.filters.from_date.set_value(range[0]);
		this.filters.to_date.set_value(range[1]).then(() => {
			this.setting_period = false;
			this.refresh();
		});
	}

	on_date_change() {
		if (this.setting_period) return;
		if (this.period.get_value() !== "custom") this.period.set_value("custom");
		this.refresh();
	}

	make_tabs() {
		this.$tabs = $(`
			<div class="hr-dash-tabs" role="tablist">
				<button class="hr-dash-tab" data-tab="attendance" role="tab">${__("Attendance")}</button>
				<button class="hr-dash-tab" data-tab="expenses" role="tab">${__("Expenses")}</button>
			</div>
		`).appendTo(this.page.main);
		this.$tabs.on("click", ".hr-dash-tab", (e) => {
			frappe.set_route("hr-dashboard", $(e.currentTarget).attr("data-tab"));
		});
	}

	show_tab(tab) {
		this.tab = tab;
		this.$tabs.find(".hr-dash-tab").each((_, el) => {
			const active = $(el).attr("data-tab") === tab;
			$(el).toggleClass("active", active).attr("aria-selected", active);
		});
		this.$body.toggle(tab === "attendance");
		this.$exp.toggle(tab === "expenses");
		// designation / employment type also narrow the expense view, so all filters stay visible
		this.refresh();
	}

	render_current() {
		if (this.tab === "expenses") this.exp && this.render_expenses();
		else this.data && this.render();
	}

	get_filters() {
		const values = {};
		Object.entries(this.filters).forEach(([key, field]) => (values[key] = field.get_value()));
		return values;
	}

	make_layout() {
		const section = (no, title, cls = "") =>
			`<div class="aa-section-title aa-numbered ${cls}"><span class="aa-section-no">${no}</span>${title}</div>`;
		this.$body = $(`
			<div class="attendance-analytics">
				<div class="aa-section-title aa-today-title"></div>
				<div class="aa-tiles aa-today"></div>

				${section("01", __("Attendance Summary"))}
				<div class="aa-section-sub aa-range-title"></div>
				<div class="aa-tiles aa-summary"></div>
				<div class="aa-hint">${__(
					"Present includes Work From Home. Absent includes working days with no attendance marked. Averages are per day over the days counted in the selected dates.",
				)}</div>

				${section("02", __("Attendance Performance"))}
				<div class="aa-grid">
					<div class="aa-card">
						<div class="aa-card-title">${__("Attendance Rate")}</div>
						<div class="aa-card-subtitle">${__("For the selected dates")}</div>
						<div class="aa-rate"></div>
					</div>
					<div class="aa-card">
						<div class="aa-table-header">
							<div class="aa-card-title aa-percent-title"></div>
							<div class="aa-group-by"></div>
						</div>
						<div class="aa-card-subtitle">${__("Attendance rate per group")}</div>
						<div class="aa-group-percent aa-scroll"></div>
					</div>
					<div class="aa-card">
						<div class="aa-card-title">${__("Month-wise Attendance %")}</div>
						<div class="aa-card-subtitle">${__("Average attendance rate of each month")}</div>
						<div class="aa-chart aa-monthly-chart"></div>
					</div>
					<div class="aa-card aa-span-3">
						<div class="aa-card-title">${__("Daily Attendance Trend")}</div>
						<div class="aa-card-subtitle">${__("Employees present and absent on each day")}</div>
						<div class="aa-chart aa-daily-chart"></div>
					</div>
				</div>

				${section("03", __("Biometric Activity"))}
				<div class="aa-tiles aa-punches"></div>

				${section("04", __("Leave Management"))}
				<div class="aa-tiles aa-leaves"></div>

				${section("05", "", "aa-breakdown-title")}
				<div class="aa-card">
					<div class="aa-card-subtitle">${__("Attendance per group for the selected dates")}</div>
					<div class="aa-table-wrapper aa-breakdown-table"></div>
				</div>

				${section("06", __("Employee-wise Attendance"))}
				<div class="aa-card">
					<div class="aa-table-header">
						<div class="aa-card-subtitle">${__(
							"Click a column to sort, an employee to open their attendance",
						)}</div>
						<input type="search" class="form-control input-xs aa-search" placeholder="${__(
							"Search employee",
						)}">
					</div>
					<div class="aa-table-wrapper aa-employee-table"></div>
				</div>
			</div>
		`).appendTo(this.page.main);

		this.group_by = "branch";
		const group_by_options = [
			["branch", __("Branch")],
			["department", __("Department")],
			["designation", __("Designation")],
			["employment_type", __("Employment Type")],
		];
		this.group_by_labels = Object.fromEntries(group_by_options);
		$(`<select class="form-control input-xs">${group_by_options
			.map(([v, l]) => `<option value="${v}">${__("By {0}", [l])}</option>`)
			.join("")}</select>`)
			.appendTo(this.$body.find(".aa-group-by"))
			.on("change", (e) => {
				this.group_by = e.target.value;
				this.render_breakdown();
				this.render_group_percent();
			});

		this.$body.on("input", ".aa-search", (e) => {
			this.search = (e.target.value || "").toLowerCase();
			this.render_table();
		});
		this.$body.on("click", "th[data-sort]", (e) => {
			const field = $(e.currentTarget).attr("data-sort");
			this.sort = { field, asc: this.sort.field === field ? !this.sort.asc : true };
			this.render_table();
		});
	}
	refresh() {
		const filters = this.get_filters();
		if (!filters.from_date || !filters.to_date || !this.$exp) return;

		const expenses = this.tab === "expenses";
		frappe
			.call({
				method: `hrms.hr.page.hr_dashboard.hr_dashboard.${
					expenses ? "get_expense_data" : "get_attendance_data"
				}`,
				args: filters,
				freeze: expenses ? !this.exp : !this.data,
			})
			.then((r) => {
				if (expenses) {
					this.exp = r.message;
					this.render_expenses();
				} else {
					this.data = r.message;
					this.render();
				}
			});
	}

	is_dark() {
		return document.documentElement.getAttribute("data-theme") === "dark";
	}

	color(series) {
		return this.is_dark() ? series.dark : series.light;
	}

	render() {
		// Present = Present + Work From Home; Absent = Absent + working days with no attendance
		const add_totals = (r) => {
			r.present_days = (r.Present || 0) + (r["Work From Home"] || 0);
			r.absent_days = (r.Absent || 0) + (r.not_marked || 0);
		};
		add_totals(this.data.kpis);
		this.data.employees.forEach(add_totals);
		Object.values(this.data.breakdowns).forEach((groups) => groups.forEach(add_totals));

		this.render_tiles();
		this.render_rate();
		this.render_group_percent();
		this.render_monthly_chart();
		this.render_daily_chart();
		this.render_punches();
		this.render_leaves();
		this.render_breakdown();
		this.render_table();
	}

	// ---------- tiles ----------

	route(doctype, filters, report) {
		return encodeURIComponent(JSON.stringify({ doctype, filters, report }));
	}

	tile({ label, value, note, series, route, hero }) {
		const dot = series ? `<span class="aa-dot" style="background:${this.color(series)}"></span>` : "";
		return `
			<div class="aa-tile ${hero ? "aa-hero" : ""} ${route ? "aa-clickable" : ""}"
				${route ? `data-route="${route}" title="${__("Open list")}"` : ""}>
				<div class="aa-tile-label">${dot}${label}</div>
				<div class="aa-tile-value">${value}</div>
				${note ? `<div class="aa-tile-note">${note}</div>` : ""}
			</div>`;
	}

	fmt(n, decimals = 0) {
		return format_number(n || 0, null, decimals);
	}

	pct(n) {
		return n === null || n === undefined ? "—" : `${format_number(n, null, 1)}%`;
	}

	att_filters(status) {
		const f = this.get_filters();
		const { from_date, to_date } = this.data.filters;
		const out = { attendance_date: ["between", [from_date, to_date]], docstatus: 1 };
		if (status) out.status = status;
		if (f.company) out.company = f.company;
		if (f.department) out.department = f.department;
		if (f.employee) out.employee = f.employee;
		else if (f.branch || f.designation || f.employment_type)
			out.employee = ["in", this.data.employees.map((e) => e.employee)];
		return out;
	}

	render_tiles() {
		const { kpis, today, filters } = this.data;
		const fmt = (n, d) => this.fmt(n, d);

		this.$body
			.find(".aa-today-title")
			.text(__("Today · {0}", [frappe.datetime.str_to_user(today.date)]));
		this.$body.find(".aa-today").html(
			[
				this.tile({
					label: __("Checked In"),
					value: fmt(today.checked_in),
					note: __("of {0} active", [fmt(today.active)]),
				}),
				this.tile({
					label: __("Not Checked In"),
					value: fmt(today.not_checked_in),
					note: __("working today, no check-in yet"),
				}),
				this.tile({ label: __("On Leave"), value: fmt(today.on_leave) }),
				this.tile({ label: __("Holiday"), value: fmt(today.holiday) }),
			].join(""),
		);

		this.$body
			.find(".aa-range-title")
			.text(
				__("{0} to {1} · {2} employees · {3} days counted", [
					frappe.datetime.str_to_user(filters.from_date),
					frappe.datetime.str_to_user(filters.to_date),
					fmt(kpis.employees),
					fmt(kpis.days),
				]),
			);

		const days = kpis.days || 0;
		const per_day = (total) => (days ? total / days : 0);
		const share = (total) =>
			kpis.employees && days ? `${format_number((per_day(total) / kpis.employees) * 100, null, 0)}%` : "—";

		this.$body.find(".aa-summary").html(
			[
				this.tile({
					label: __("Avg Present / Day"),
					value: fmt(per_day(kpis.present_days), 1),
					note: __("{0} of employees · {1} present days in total", [
						share(kpis.present_days),
						fmt(kpis.present_days),
					]),
					series: STATUS_SERIES[0],
					route: this.route("Attendance", this.att_filters(["in", ["Present", "Work From Home"]])),
					hero: true,
				}),
				this.tile({
					label: __("Avg Absent / Day"),
					value: fmt(per_day(kpis.absent_days), 1),
					note: __("{0} of employees · {1} absent days ({2} not marked)", [
						share(kpis.absent_days),
						fmt(kpis.absent_days),
						fmt(kpis.not_marked),
					]),
					series: STATUS_SERIES[4],
					hero: true,
				}),
				this.tile({
					label: __("Half Day"),
					value: fmt(kpis["Half Day"]),
					note: __("days in total"),
					series: STATUS_SERIES[2],
					route: this.route("Attendance", this.att_filters("Half Day")),
				}),
				this.tile({
					label: __("On Leave"),
					value: fmt(kpis["On Leave"]),
					note: __("days in total"),
					series: STATUS_SERIES[3],
					route: this.route("Attendance", this.att_filters("On Leave")),
				}),
				this.tile({
					label: __("Late Entries"),
					value: fmt(kpis.late_entry),
					series: EXCEPTION_SERIES[0],
					route: this.route("Attendance", { ...this.att_filters(), late_entry: 1 }),
				}),
				this.tile({
					label: __("Early Exits"),
					value: fmt(kpis.early_exit),
					series: EXCEPTION_SERIES[1],
					route: this.route("Attendance", { ...this.att_filters(), early_exit: 1 }),
				}),
			].join(""),
		);
	}

	// ---------- performance ----------

	render_rate() {
		const { kpis } = this.data;
		const value = kpis.attendance_percent;
		const r = 52;
		const circumference = 2 * Math.PI * r;
		const filled = value === null ? 0 : (Math.min(value, 100) / 100) * circumference;
		const legend = [
			[STATUS_SERIES[0], __("Present"), kpis.present_days],
			[STATUS_SERIES[2], __("Half Day"), kpis["Half Day"]],
			[STATUS_SERIES[4], __("Absent"), kpis.absent_days],
			[STATUS_SERIES[3], __("On Leave"), kpis["On Leave"]],
		];
		this.$body.find(".aa-rate").html(`
			<div class="aa-ring">
				<svg viewBox="0 0 128 128" role="img" aria-label="${__("Attendance rate {0}", [this.pct(value)])}">
					<circle cx="64" cy="64" r="${r}" fill="none" stroke="var(--subtle-fg)" stroke-width="12"></circle>
					<circle cx="64" cy="64" r="${r}" fill="none" stroke="${this.color(STATUS_SERIES[0])}"
						stroke-width="12" stroke-linecap="round" transform="rotate(-90 64 64)"
						stroke-dasharray="${filled} ${circumference}"></circle>
				</svg>
				<div class="aa-ring-label">
					<div class="aa-ring-value">${this.pct(value)}</div>
					<div class="aa-ring-caption">${__("Attendance")}</div>
				</div>
			</div>
			<div class="aa-rate-legend">${legend
				.map(
					([s, label, n]) => `<div><span class="aa-dot" style="background:${this.color(s)}"></span>
					${label}<b>${this.fmt(n)}</b></div>`,
				)
				.join("")}</div>
			<div class="aa-hint">${__("(Present + ½ Half Day) ÷ (working days − leave days)")}</div>
		`);
	}

	render_group_percent() {
		const label = this.group_by_labels[this.group_by];
		this.$body.find(".aa-percent-title").text(__("{0}-wise Attendance", [label]));
		const $el = this.$body.find(".aa-group-percent");
		const groups = [...(this.data.breakdowns[this.group_by] || [])].sort(
			(a, b) => (b.attendance_percent ?? -1) - (a.attendance_percent ?? -1),
		);
		if (!groups.length) return this.empty($el);

		const bar_color = this.color(STATUS_SERIES[0]);
		$el.html(
			groups
				.map((g) => {
					const pct = g.attendance_percent;
					const width = pct === null ? 0 : Math.max(0, Math.min(pct, 100));
					const tip = __("{0}: {1} employees, {2} present days, {3} absent days", [
						g.name,
						g.employees,
						g.present_days,
						g.absent_days,
					]);
					return `
						<div class="aa-bar-row" title="${frappe.utils.escape_html(tip)}">
							<div class="aa-bar-label">${frappe.utils.escape_html(g.name)}</div>
							<div class="aa-bar-track"><div class="aa-bar" style="width:${width}%;background:${bar_color}"></div></div>
							<div class="aa-bar-value">${this.pct(pct)}</div>
						</div>`;
				})
				.join(""),
		);
	}

	render_monthly_chart() {
		const el = this.$body.find(".aa-monthly-chart")[0];
		const months = (this.data.monthly || []).filter((m) => m.marked);
		if (!months.length) return this.empty(el, __("No attendance marked in these months"));
		$(el).empty();
		new frappe.Chart(el, {
			type: "bar",
			height: 220,
			data: {
				labels: months.map((m) => moment(m.month, "YYYY-MM").format("MMM YY")),
				datasets: [{ name: __("Attendance %"), values: months.map((m) => m.attendance_percent || 0) }],
			},
			colors: [this.color(STATUS_SERIES[0])],
			barOptions: { spaceRatio: 0.5 },
			axisOptions: { xAxisMode: "tick", yAxisMode: "span" },
			tooltipOptions: { formatTooltipY: (v) => `${format_number(v, null, 1)}%` },
		});
	}

	labels() {
		return this.data.daily.labels.map((d) => moment(d).format("D MMM"));
	}

	empty(el, message) {
		$(el).html(`<div class="aa-empty">${message || __("No attendance in this range")}</div>`);
	}

	render_daily_chart() {
		const el = this.$body.find(".aa-daily-chart")[0];
		const { datasets } = this.data.daily;
		const sum = (keys, i) => keys.reduce((s, k) => s + (datasets[k][i] || 0), 0);
		const present = datasets.Present.map((_, i) => sum(["Present", "Work From Home"], i));
		const absent = datasets.Present.map((_, i) => sum(["Absent", "Not Marked"], i));
		if (!present.some((v) => v) && !absent.some((v) => v)) return this.empty(el);

		$(el).empty();
		new frappe.Chart(el, {
			type: "line",
			height: 240,
			data: {
				labels: this.labels(),
				datasets: [
					{ name: __("Present"), values: present },
					{ name: __("Absent"), values: absent },
				],
			},
			colors: [this.color(STATUS_SERIES[0]), this.color(STATUS_SERIES[4])],
			lineOptions: { regionFill: 0, hideDots: 0, dotSize: 4 },
			axisOptions: { xIsSeries: 1, xAxisMode: "tick", yAxisMode: "span" },
			tooltipOptions: { formatTooltipY: (v) => __("{0} employees", [v]) },
		});
	}

	// ---------- biometric & leave ----------

	render_punches() {
		const { punches, kpis, filters } = this.data;
		const f = this.get_filters();
		const report_filters = {
			from_date: filters.from_date,
			to_date: filters.to_date,
			...(f.company ? { company: f.company } : {}),
			...(f.employee ? { employee: f.employee } : {}),
			...(f.department ? { department: f.department } : {}),
			...(f.branch ? { branch: f.branch } : {}),
		};
		this.$body.find(".aa-punches").html(
			[
				this.tile({
					label: __("Employees Punched"),
					value: this.fmt(punches.employees_punched),
					note: __("of {0} employees", [this.fmt(kpis.employees)]),
					route: this.route(null, report_filters, "Employee Checkin Report"),
				}),
				this.tile({
					label: __("Total Punches"),
					value: this.fmt(punches.total_punches),
					note: __("check-ins and check-outs"),
					route: this.route(null, report_filters, "Employee Checkin Report"),
				}),
				this.tile({
					label: __("Missing Punch Out"),
					value: this.fmt(punches.missing_punch_out),
					note: __("days with a punch in but no punch out"),
					route: this.route(
						null,
						{ ...report_filters, status: "Missing Punch Out" },
						"Employee Checkin Report",
					),
				}),
			].join(""),
		);
	}

	render_leaves() {
		const { leaves, kpis, filters } = this.data;
		const f = this.get_filters();
		const leave_filters = (status) => ({
			status,
			from_date: ["<=", filters.to_date],
			to_date: [">=", filters.from_date],
			...(f.company ? { company: f.company } : {}),
			...(f.employee ? { employee: f.employee } : {}),
		});
		this.$body.find(".aa-leaves").html(
			[
				this.tile({
					label: __("Pending Leave Applications"),
					value: this.fmt(leaves.Open),
					note: __("waiting for approval"),
					route: this.route("Leave Application", leave_filters("Open")),
				}),
				this.tile({
					label: __("Approved Leaves"),
					value: this.fmt(leaves.Approved),
					route: this.route("Leave Application", leave_filters("Approved")),
				}),
				this.tile({
					label: __("Rejected Leaves"),
					value: this.fmt(leaves.Rejected),
					route: this.route("Leave Application", leave_filters("Rejected")),
				}),
				this.tile({
					label: __("Pending Attendance Requests"),
					value: this.fmt(kpis.pending_requests),
					note: __("waiting for approval"),
					route: this.route("Attendance Request", {
						docstatus: 0,
						...(f.employee ? { employee: f.employee } : {}),
					}),
				}),
			].join(""),
		);
	}

	// ---------- tables ----------

	summary_columns() {
		return [
			{ field: "present_days", label: __("Present"), num: 1 },
			{ field: "absent_days", label: __("Absent"), num: 1 },
			{ field: "Half Day", label: __("Half Day"), num: 1 },
			{ field: "On Leave", label: __("On Leave"), num: 1 },
			{ field: "late_entry", label: __("Late"), num: 1 },
			{ field: "early_exit", label: __("Early Exit"), num: 1 },
			{ field: "attendance_percent", label: __("Attendance %"), num: 1 },
		];
	}

	render_breakdown() {
		const label = this.group_by_labels[this.group_by];
		this.$body
			.find(".aa-breakdown-title")
			.html(`<span class="aa-section-no">05</span>${__("{0}-wise Attendance Report", [label])}`);
		const groups = this.data.breakdowns[this.group_by] || [];
		const columns = [{ field: "employees", label: __("Employees"), num: 1 }, ...this.summary_columns()];
		const totals = {};
		columns.forEach(({ field }) => (totals[field] = groups.reduce((sum, g) => sum + (g[field] || 0), 0)));
		totals.attendance_percent = this.data.kpis.attendance_percent;
		const cell = (row, field) =>
			field === "attendance_percent" ? this.pct(row[field]) : this.fmt(row[field]);

		this.$body.find(".aa-breakdown-table").html(
			groups.length
				? `<table class="table aa-table aa-static">
					<thead><tr><th>${label}</th>${columns
						.map((c) => `<th class="text-right">${c.label}</th>`)
						.join("")}</tr></thead>
					<tbody>${groups
						.map(
							(g) =>
								`<tr><td>${frappe.utils.escape_html(g.name)}</td>${columns
									.map((c) => `<td class="text-right">${cell(g, c.field)}</td>`)
									.join("")}</tr>`,
						)
						.join("")}</tbody>
					<tfoot><tr><td>${__("Total")}</td>${columns
						.map((c) => `<td class="text-right">${cell(totals, c.field)}</td>`)
						.join("")}</tr></tfoot>
				</table>`
				: `<div class="aa-empty">${__("No attendance in this range")}</div>`,
		);
	}

	render_table() {
		const columns = [
			{ field: "employee_name", label: __("Employee") },
			{ field: "branch", label: __("Branch") },
			{ field: "department", label: __("Department") },
			...this.summary_columns(),
		];
		const { field, asc } = this.sort;
		const rows = this.data.employees
			.filter(
				(r) =>
					!this.search ||
					(r.employee_name || "").toLowerCase().includes(this.search) ||
					r.employee.toLowerCase().includes(this.search),
			)
			.sort((a, b) => {
				const x = a[field] ?? -1;
				const y = b[field] ?? -1;
				const cmp = typeof x === "string" ? x.localeCompare(y) : x - y;
				return asc ? cmp : -cmp;
			});
		const { from_date, to_date } = this.data.filters;

		const head = columns
			.map((c) => {
				const arrow = c.field === field ? (asc ? " ↑" : " ↓") : "";
				return `<th data-sort="${c.field}" class="${c.num ? "text-right" : ""}">${c.label}${arrow}</th>`;
			})
			.join("");
		const body = rows
			.map((r) => {
				const route = this.route("Attendance", {
					employee: r.employee,
					attendance_date: ["between", [from_date, to_date]],
				});
				return `<tr>${columns
					.map((c) => {
						if (c.field === "employee_name") {
							return `<td><a data-route="${route}">${frappe.utils.escape_html(
								r.employee_name || r.employee,
							)}</a><div class="text-muted small">${r.employee}</div></td>`;
						}
						if (c.field === "department" || c.field === "branch") {
							return `<td>${frappe.utils.escape_html(r[c.field] || "—")}</td>`;
						}
						if (c.field === "attendance_percent") {
							return `<td class="text-right">${this.pct(r.attendance_percent)}</td>`;
						}
						return `<td class="text-right">${this.fmt(r[c.field])}</td>`;
					})
					.join("")}</tr>`;
			})
			.join("");

		this.$body.find(".aa-employee-table").html(
			rows.length
				? `<table class="table aa-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
				: `<div class="aa-empty">${__("No employees match")}</div>`,
		);
	}

	// =========================== Expenses tab ===========================

	make_expense_layout() {
		this.$exp = $(`
			<div class="attendance-analytics hr-dash-expenses" style="display:none">
				<div class="aa-section-title aa-exp-range"></div>
				<div class="aa-tiles aa-exp-kpis"></div>
				<div class="aa-card">
					<div class="aa-card-title">${__("Approval Pipeline")}</div>
					<div class="aa-card-subtitle">${__(
						"Claims in each workflow stage, with their claimed amount. Click a stage to open the claims.",
					)}</div>
					<div class="aa-pipeline"></div>
				</div>
				<div class="aa-grid">
					<div class="aa-card aa-span-2">
						<div class="aa-card-title">${__("Claimed vs Approved")}</div>
						<div class="aa-card-subtitle aa-exp-trend-subtitle"></div>
						<div class="aa-chart aa-exp-trend"></div>
					</div>
					<div class="aa-card">
						<div class="aa-card-title">${__("Claims by Expense Type")}</div>
						<div class="aa-card-subtitle">${__("Claimed amount per expense type")}</div>
						<div class="aa-exp-types"></div>
					</div>
					<div class="aa-card aa-span-3">
						<div class="aa-table-header">
							<div>
								<div class="aa-card-title aa-exp-breakdown-title"></div>
								<div class="aa-card-subtitle">${__("Expense claims per group for the selected range")}</div>
							</div>
							<div class="aa-exp-group-by"></div>
						</div>
						<div class="aa-exp-group-bars"></div>
						<div class="aa-table-wrapper aa-exp-breakdown-table"></div>
					</div>
				</div>
				<div class="aa-card">
					<div class="aa-card-title">${__("Employee Advances")}</div>
					<div class="aa-card-subtitle">${__(
						"Advances requested in the range. Outstanding = paid − settled in claims − returned.",
					)}</div>
					<div class="aa-tiles aa-exp-advances"></div>
				</div>
				<div class="aa-card">
					<div class="aa-table-header">
						<div>
							<div class="aa-card-title">${__("Employee Expense Summary")}</div>
							<div class="aa-card-subtitle">${__(
								"Click a column to sort, an employee to open their claims",
							)}</div>
						</div>
						<input type="search" class="form-control input-xs aa-exp-search" placeholder="${__(
							"Search employee",
						)}">
					</div>
					<div class="aa-table-wrapper aa-exp-employee-table"></div>
				</div>
			</div>
		`).appendTo(this.page.main);

		this.exp_group_by = "branch";
		$(`<select class="form-control input-xs">${[
			["branch", __("Branch")],
			["department", __("Department")],
			["designation", __("Designation")],
			["employment_type", __("Employment Type")],
		]
			.map(([v, l]) => `<option value="${v}">${__("By {0}", [l])}</option>`)
			.join("")}</select>`)
			.appendTo(this.$exp.find(".aa-exp-group-by"))
			.on("change", (e) => {
				this.exp_group_by = e.target.value;
				this.render_expense_breakdown();
			});

		this.$exp.on("input", ".aa-exp-search", (e) => {
			this.exp_search = (e.target.value || "").toLowerCase();
			this.render_expense_table();
		});
		this.$exp.on("click", "th[data-exp-sort]", (e) => {
			const field = $(e.currentTarget).attr("data-exp-sort");
			this.exp_sort = { field, asc: this.exp_sort.field === field ? !this.exp_sort.asc : false };
			this.render_expense_table();
		});
	}

	money(value) {
		return format_currency(value || 0, this.exp.currency, 0);
	}

	claim_route(extra = {}) {
		const f = this.get_filters();
		const filters = {
			posting_date: ["between", [this.exp.filters.from_date, this.exp.filters.to_date]],
			...extra,
		};
		if (f.company) filters.company = f.company;
		if (f.department) filters.department = f.department;
		if (f.employee) filters.employee = f.employee;
		else if (f.branch || f.designation || f.employment_type)
			filters.employee = ["in", this.exp.employees.map((e) => e.employee)];
		return this.route("Expense Claim", filters);
	}

	render_expenses() {
		const { kpis, filters } = this.exp;
		const fmt = (n) => format_number(n, null, 0);
		this.$exp
			.find(".aa-exp-range")
			.text(
				__("{0} to {1} · {2} employees with claims", [
					frappe.datetime.str_to_user(filters.from_date),
					frappe.datetime.str_to_user(filters.to_date),
					fmt(kpis.employees_with_claims),
				]),
			);

		this.$exp.find(".aa-exp-kpis").html(
			[
				this.tile({
					label: __("Total Claimed"),
					value: this.money(kpis.claimed),
					note: __("{0} claims · average {1}", [fmt(kpis.claims), this.money(kpis.average_claim)]),
					hero: true,
					route: this.claim_route({ docstatus: ["!=", 2] }),
				}),
				this.tile({
					label: __("Approved"),
					value: this.money(kpis.approved),
					note: __("sanctioned on approved claims"),
					route: this.claim_route({ docstatus: 1 }),
				}),
				this.tile({
					label: __("Reimbursed"),
					value: this.money(kpis.reimbursed),
					note: __("already paid out"),
					route: this.claim_route({ status: "Paid" }),
				}),
				this.tile({
					label: __("Outstanding"),
					value: this.money(kpis.outstanding),
					note: __("approved, not yet paid"),
					route: this.claim_route({ status: "Unpaid", docstatus: 1 }),
				}),
				this.tile({
					label: __("Pending Approval"),
					value: this.money(kpis.pending_amount),
					note: __("{0} claims waiting", [fmt(kpis.pending_count)]),
					route: this.claim_route({ workflow_state: ["like", "Pending%"] }),
				}),
				this.tile({
					label: __("Rejected"),
					value: this.money(kpis.rejected_amount),
					note: __("{0} claims", [fmt(kpis.rejected_count)]),
					route: this.claim_route({ workflow_state: "Rejected" }),
				}),
			].join(""),
		);

		this.render_pipeline();
		this.render_expense_trend();
		this.render_expense_types();
		this.render_expense_breakdown();
		this.render_advances();
		this.render_expense_table();
	}

	render_pipeline() {
		const stage_labels = {
			Draft: __("Draft"),
			"Pending Approval": __("Pending Approval"),
			Approved: __("Approved"),
			"Payment Completed": __("Payment Completed"),
			Rejected: __("Rejected"),
		};
		const stage_filters = {
			Draft: { workflow_state: "Draft" },
			"Pending Approval": { workflow_state: ["like", "Pending%"] },
			Approved: { workflow_state: "Approved" },
			"Payment Completed": { workflow_state: "Payment Completed" },
			Rejected: { workflow_state: "Rejected" },
		};
		const box = (s) => `
			<div class="aa-stage ${s.stage === "Rejected" ? "aa-stage-exit" : ""}"
				data-route="${this.claim_route(stage_filters[s.stage])}" title="${__("Open claims")}">
				<div class="aa-tile-label">${stage_labels[s.stage]}</div>
				<div class="aa-tile-value">${format_number(s.count, null, 0)}</div>
				<div class="aa-tile-note">${this.money(s.amount)}</div>
			</div>`;
		const main = this.exp.stages.filter((s) => s.stage !== "Rejected");
		const rejected = this.exp.stages.find((s) => s.stage === "Rejected");
		this.$exp.find(".aa-pipeline").html(`
			<div class="aa-pipeline-row">
				${main.map(box).join(`<div class="aa-stage-arrow" aria-hidden="true">→</div>`)}
				<div class="aa-stage-divider" aria-hidden="true"></div>
				${box(rejected)}
			</div>`);
	}

	render_expense_trend() {
		const { trend } = this.exp;
		this.$exp
			.find(".aa-exp-trend-subtitle")
			.text(trend.monthly ? __("Amount per month") : __("Amount per day"));
		const el = this.$exp.find(".aa-exp-trend")[0];
		if (!trend.claimed.some((v) => v) && !trend.approved.some((v) => v)) {
			return this.empty(el, __("No expense claims in this range"));
		}
		const labels = trend.labels.map((l) =>
			trend.monthly ? moment(l + "-01").format("MMM YYYY") : moment(l).format("D MMM"),
		);
		$(el).empty();
		new frappe.Chart(el, {
			type: "bar",
			height: 260,
			data: {
				labels,
				datasets: EXPENSE_SERIES.map((s) => ({ name: s.label, values: trend[s.key] })),
			},
			colors: EXPENSE_SERIES.map((s) => this.color(s)),
			barOptions: { spaceRatio: trend.monthly ? 0.6 : 0.3 },
			axisOptions: { xIsSeries: 1, xAxisMode: "tick", yAxisMode: "span", shortenYAxisNumbers: 1 },
			tooltipOptions: { formatTooltipY: (v) => this.money(v) },
		});
	}

	bar_list($el, rows, { label, value, note, empty }) {
		if (!rows.length) return this.empty($el, empty);
		const max = Math.max(...rows.map(value), 0) || 1;
		const bar_color = this.color(EXPENSE_SERIES[0]);
		$el.html(
			rows
				.map((r) => {
					const tip = frappe.utils.escape_html(`${label(r)}: ${this.money(value(r))}${note ? " · " + note(r) : ""}`);
					return `
						<div class="aa-bar-row aa-bar-row-wide" title="${tip}">
							<div class="aa-bar-label">${frappe.utils.escape_html(label(r))}</div>
							<div class="aa-bar-track"><div class="aa-bar" style="width:${(value(r) / max) * 100}%;background:${bar_color}"></div></div>
							<div class="aa-bar-value">${this.money(value(r))}</div>
						</div>`;
				})
				.join(""),
		);
	}

	render_expense_types() {
		this.bar_list(this.$exp.find(".aa-exp-types"), this.exp.by_type, {
			label: (r) => r.expense_type,
			value: (r) => r.claimed || 0,
			note: (r) => __("{0} items, {1} sanctioned", [r.items, this.money(r.sanctioned)]),
			empty: __("No expense claims in this range"),
		});
	}

	render_expense_breakdown() {
		const labels = {
			branch: __("Branch"),
			department: __("Department"),
			designation: __("Designation"),
			employment_type: __("Employment Type"),
		};
		const label = labels[this.exp_group_by];
		this.$exp.find(".aa-exp-breakdown-title").text(__("Expenses by {0}", [label]));
		const groups = this.exp.breakdowns[this.exp_group_by] || [];

		this.bar_list(this.$exp.find(".aa-exp-group-bars"), groups, {
			label: (g) => g.name,
			value: (g) => g.claimed,
			note: (g) => __("{0} claims", [g.claims]),
			empty: __("No expense claims in this range"),
		});

		const columns = [
			["employees", __("Employees"), "num"],
			["claims", __("Claims"), "num"],
			["claimed", __("Claimed")],
			["approved", __("Approved")],
			["reimbursed", __("Reimbursed")],
			["outstanding", __("Outstanding")],
			["pending_amount", __("Pending Approval")],
			["rejected_amount", __("Rejected")],
		];
		const cell = (row, key, kind) =>
			kind === "num" ? format_number(row[key] || 0, null, 0) : this.money(row[key]);
		const totals = {};
		columns.forEach(([key]) => (totals[key] = groups.reduce((sum, g) => sum + (g[key] || 0), 0)));

		this.$exp.find(".aa-exp-breakdown-table").html(
			groups.length
				? `<table class="table aa-table aa-static">
					<thead><tr><th>${label}</th>${columns
						.map(([, l]) => `<th class="text-right">${l}</th>`)
						.join("")}</tr></thead>
					<tbody>${groups
						.map(
							(g) =>
								`<tr><td>${frappe.utils.escape_html(g.name)}</td>${columns
									.map(([key, , kind]) => `<td class="text-right">${cell(g, key, kind)}</td>`)
									.join("")}</tr>`,
						)
						.join("")}</tbody>
					<tfoot><tr><td>${__("Total")}</td>${columns
						.map(([key, , kind]) => `<td class="text-right">${cell(totals, key, kind)}</td>`)
						.join("")}</tr></tfoot>
				</table>`
				: "",
		);
	}

	render_advances() {
		const a = this.exp.advances || {};
		const f = this.get_filters();
		const route = this.route("Employee Advance", {
			posting_date: ["between", [this.exp.filters.from_date, this.exp.filters.to_date]],
			...(f.employee ? { employee: f.employee } : {}),
		});
		this.$exp.find(".aa-exp-advances").html(
			[
				this.tile({
					label: __("Requested"),
					value: this.money(a.requested),
					note: __("{0} advance(s)", [format_number(a.count || 0, null, 0)]),
					route,
				}),
				this.tile({ label: __("Paid"), value: this.money(a.paid) }),
				this.tile({ label: __("Settled in Claims"), value: this.money(a.claimed) }),
				this.tile({ label: __("Returned"), value: this.money(a.returned) }),
				this.tile({
					label: __("Outstanding"),
					value: this.money(a.outstanding),
					note: __("{0} pending approval", [format_number(a.stages?.["Pending Approval"] || 0, null, 0)]),
				}),
			].join(""),
		);
	}

	render_expense_table() {
		const columns = [
			{ field: "employee_name", label: __("Employee") },
			{ field: "branch", label: __("Branch") },
			{ field: "department", label: __("Department") },
			{ field: "claims", label: __("Claims"), num: 1 },
			{ field: "claimed", label: __("Claimed"), money: 1 },
			{ field: "approved", label: __("Approved"), money: 1 },
			{ field: "reimbursed", label: __("Reimbursed"), money: 1 },
			{ field: "outstanding", label: __("Outstanding"), money: 1 },
			{ field: "pending_amount", label: __("Pending Approval"), money: 1 },
			{ field: "advance_outstanding", label: __("Advance Outstanding"), money: 1 },
		];
		const { field, asc } = this.exp_sort;
		const rows = this.exp.employees
			.filter(
				(r) =>
					!this.exp_search ||
					(r.employee_name || "").toLowerCase().includes(this.exp_search) ||
					r.employee.toLowerCase().includes(this.exp_search),
			)
			.sort((a, b) => {
				const x = a[field] ?? "";
				const y = b[field] ?? "";
				const cmp = typeof x === "string" ? x.localeCompare(y) : x - y;
				return asc ? cmp : -cmp;
			});

		const head = columns
			.map((c) => {
				const arrow = c.field === field ? (asc ? " ↑" : " ↓") : "";
				return `<th data-exp-sort="${c.field}" class="${c.num || c.money ? "text-right" : ""}">${c.label}${arrow}</th>`;
			})
			.join("");
		const body = rows
			.map((r) => {
				const route = this.route("Expense Claim", {
					employee: r.employee,
					posting_date: ["between", [this.exp.filters.from_date, this.exp.filters.to_date]],
				});
				return `<tr>${columns
					.map((c) => {
						if (c.field === "employee_name") {
							return `<td><a data-route="${route}">${frappe.utils.escape_html(
								r.employee_name || r.employee,
							)}</a><div class="text-muted small">${r.employee}</div></td>`;
						}
						if (c.money) return `<td class="text-right">${this.money(r[c.field])}</td>`;
						if (c.num) return `<td class="text-right">${format_number(r[c.field] || 0, null, 0)}</td>`;
						return `<td>${frappe.utils.escape_html(r[c.field] || "—")}</td>`;
					})
					.join("")}</tr>`;
			})
			.join("");

		this.$exp.find(".aa-exp-employee-table").html(
			rows.length
				? `<table class="table aa-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`
				: `<div class="aa-empty">${__("No expense claims for the selected filters")}</div>`,
		);
	}
}
