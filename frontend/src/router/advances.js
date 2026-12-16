const routes = [
	{
		name: "EmployeeAdvanceListView",
		path: "/employee-advances",
		component: () => import("@/views/employee_advance/List.vue"),
	},
	{
		name: "EmployeeAdvanceFormView",
		path: "/employee-advances/new",
		component: () => import("@/views/employee_advance/AdvancePage.vue"),
	},
	{
		name: "EmployeeAdvanceDetailView",
		path: "/employee-advances/:id",
		props: true,
		component: () => import("@/views/employee_advance/AdvancePage.vue"),
	},
	{
		// the previous generic form, kept for fields the advance page does not cover
		name: "EmployeeAdvanceFullFormView",
		path: "/employee-advances/:id/form",
		props: true,
		component: () => import("@/views/employee_advance/Form.vue"),
	},
]

export default routes
