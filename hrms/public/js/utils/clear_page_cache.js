// Without developer mode, Frappe stores a desk page's script in localStorage and keeps
// reusing it until the next `bench build` (or for two days), so after a deploy users can
// keep seeing an old version of these pages. (Frappe's "_dynamic_page" opt-out never takes
// effect: the client reads it from the docs list instead of the page doc.)
// Dropping the cached copies on every desk load makes each reload fetch the current script;
// within one session the page still stays in memory, so this adds one request per page.
["expense-claim-view", "employee-advance-view", "hr-dashboard"].forEach((name) => {
	try {
		localStorage.removeItem("_page:" + name);
	} catch (e) {
		// localStorage can be unavailable (private mode); nothing is cached then
	}
});
