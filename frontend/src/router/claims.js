const routes = [
	{
		name: "ExpenseClaimListView",
		path: "/expense-claims",
		component: () => import("@/views/expense_claim/List.vue"),
	},
	{
		name: "ExpenseClaimFormView",
		path: "/expense-claims/new",
		component: () => import("@/views/expense_claim/ClaimPage.vue"),
	},
	{
		name: "ExpenseClaimDetailView",
		path: "/expense-claims/:id",
		props: true,
		component: () => import("@/views/expense_claim/ClaimPage.vue"),
	},
	{
		// the previous generic form, kept for fields the claim page does not cover
		name: "ExpenseClaimFullFormView",
		path: "/expense-claims/:id/form",
		props: true,
		component: () => import("@/views/expense_claim/Form.vue"),
	},
]

export default routes
