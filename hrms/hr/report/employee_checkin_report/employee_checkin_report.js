// Copyright (c) 2026, Frappe Technologies Pvt. Ltd. and contributors
// For license information, please see license.txt

const ECR_STATUS_COLORS = {
	Present: "green",
	"Work From Home": "green",
	Absent: "red",
	"Missing Punch Out": "orange",
	"Missing Punch In": "orange",
	"Half Day": "orange",
	"Checked In": "blue",
	"On Leave": "blue",
	"Not Punched": "gray",
	Holiday: "gray",
	"Weekly Off": "gray",
};

frappe.query_reports["Employee Checkin Report"] = {
	filters: [
		{
			fieldname: "from_date",
			label: __("From Date"),
			fieldtype: "Date",
			reqd: 1,
			default: frappe.datetime.month_start(),
		},
		{
			fieldname: "to_date",
			label: __("To Date"),
			fieldtype: "Date",
			reqd: 1,
			default: frappe.datetime.get_today(),
		},
		{
			fieldname: "company",
			label: __("Company"),
			fieldtype: "Link",
			options: "Company",
			default: frappe.defaults.get_user_default("Company"),
		},
		{
			fieldname: "employee",
			label: __("Employee"),
			fieldtype: "Link",
			options: "Employee",
		},
		{
			fieldname: "department",
			label: __("Department"),
			fieldtype: "Link",
			options: "Department",
		},
		{
			fieldname: "branch",
			label: __("Branch"),
			fieldtype: "Link",
			options: "Branch",
		},
		{
			fieldname: "status",
			label: __("Status"),
			fieldtype: "Select",
			options: [
				"",
				"Present",
				"Absent",
				"Missing Punch Out",
				"Missing Punch In",
				"Checked In",
				"Not Punched",
				"Half Day",
				"On Leave",
				"Work From Home",
				"Holiday",
				"Weekly Off",
			],
		},
	],

	formatter(value, row, column, data, default_formatter) {
		if (!data) return default_formatter(value, row, column, data);
		if (column.fieldname === "status" && value) {
			const color = ECR_STATUS_COLORS[value] || "gray";
			return `<span class="indicator-pill ${color} ellipsis">${__(value)}</span>`;
		}
		value = default_formatter(value, row, column, data);
		if (data.status === "Absent" && ["date", "day", "employee_name"].includes(column.fieldname)) {
			return `<span style="color: var(--red-600)">${value}</span>`;
		}
		if (["punch_in", "punch_out"].includes(column.fieldname) && !data[column.fieldname]) {
			const missing = ["Missing Punch Out", "Missing Punch In"].includes(data.status);
			return `<span class="${missing ? "text-danger" : "text-muted"}">${missing ? __("Missing") : "-"}</span>`;
		}
		return value;
	},
};
