<template>
	<ion-page>
		<ion-content :fullscreen="true">
			<div class="flex flex-col min-h-full w-full sm:w-96 bg-gray-50">
				<!-- Header -->
				<header
					class="flex flex-row bg-white shadow-sm py-4 px-3 items-center gap-2 sticky top-0 z-[1000]"
				>
					<Button variant="ghost" class="!pl-0 hover:bg-white" @click="router.back()">
						<FeatherIcon name="chevron-left" class="h-5 w-5" />
					</Button>
					<h2 class="text-xl font-semibold text-gray-900 whitespace-nowrap">
						{{ props.id ? __("Employee Advance") : __("New Employee Advance") }}
					</h2>
					<Badge
						v-if="props.id && advance"
						:label="__(advance.state)"
						:theme="stateTheme(advance.state)"
						class="whitespace-nowrap ml-auto"
					/>
					<Dropdown
						v-if="props.id && ctx"
						:options="[
							{ label: __('Print'), icon: 'printer', onClick: printDoc },
							{ label: __('Download PDF'), icon: 'download', onClick: downloadDoc },
						]"
						:button="{ label: __('Menu'), icon: 'more-vertical', variant: 'ghost' }"
					/>
				</header>

				<div v-if="loading" class="flex justify-center p-10">
					<LoadingIndicator class="w-6 h-6 text-gray-500" />
				</div>

				<div v-else-if="ctx" class="flex flex-col gap-3 px-3 pt-3">
					<!-- 1. Employee -->
					<section class="eam-card">
						<div class="eam-title">
							{{ props.id ? __("Employee & Request Details") : __("Employee Details") }}
						</div>
						<div v-if="employee" class="flex gap-3 items-start">
							<div class="flex flex-col gap-2 items-center shrink-0">
								<img
									v-if="employee.image"
									:src="employee.image"
									class="w-20 h-20 rounded-lg object-cover border"
								/>
								<div
									v-else
									class="w-20 h-20 rounded-lg bg-green-50 text-green-700 text-2xl font-semibold flex items-center justify-center border"
								>
									{{ initials(employee.employee_name) }}
								</div>
								<label
									v-if="ctx.can_change_photo && editing"
									class="text-xs text-green-700 border border-green-600 rounded px-2 py-1"
								>
									{{ __("Change Photo") }}
									<input type="file" accept="image/*" class="hidden" @change="changePhoto" />
								</label>
							</div>
							<dl class="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-sm min-w-0">
								<template v-for="row in employeeRows" :key="row[0]">
									<dt class="text-gray-500 whitespace-nowrap">{{ row[0] }}</dt>
									<dd class="text-gray-900 break-words">: {{ row[1] || "-" }}</dd>
								</template>
							</dl>
						</div>
						<div v-else class="text-sm text-gray-500">
							{{ __("No active Employee is linked to your user.") }}
						</div>

						<div v-if="props.id" class="grid grid-cols-2 gap-2 mt-4">
							<div v-for="box in requestBoxes" :key="box.label">
								<div class="eam-label">{{ box.label }}</div>
								<div class="eam-readonly">{{ box.value || "-" }}</div>
							</div>
						</div>
					</section>

					<!-- 2. Advance details -->
					<section class="eam-card">
						<div class="eam-title">{{ __("Advance Details") }}</div>
						<template v-if="editing">
							<p class="text-xs text-gray-500 -mt-2 mb-3">
								{{
									__(
										"Enter the amount you need in advance and what it is for. You settle it later through an Expense Claim."
									)
								}}
							</p>
							<label class="eam-label eam-reqd">{{ __("Advance Amount ({0})", [currency]) }}</label>
							<input
								v-model.number="advance.advance_amount"
								type="number"
								min="0"
								step="0.01"
								class="eam-input eam-accent"
								:placeholder="__('Enter amount')"
							/>
							<label class="eam-label eam-reqd mt-3">{{ __("Purpose") }}</label>
							<textarea
								v-model="advance.purpose"
								rows="3"
								class="eam-input"
								:placeholder="__('What is the advance for?')"
							/>
							<div class="text-xs text-gray-500">{{ __("Purpose is mandatory") }}</div>
						</template>
						<template v-else>
							<div class="grid grid-cols-2 gap-2">
								<div>
									<div class="eam-label">{{ __("Advance Amount") }}</div>
									<div class="eam-readonly">{{ money(advance.advance_amount) }}</div>
								</div>
								<div>
									<div class="eam-label">{{ __("Mode of Payment") }}</div>
									<div class="eam-readonly">{{ advance.mode_of_payment || "-" }}</div>
								</div>
							</div>
							<div class="eam-label mt-3">{{ __("Purpose") }}</div>
							<div class="eam-readonly whitespace-pre-line">{{ advance.purpose || "-" }}</div>
						</template>
					</section>

					<!-- 3. Payment & settlement -->
					<section v-if="submitted" class="eam-card">
						<div class="eam-title">{{ __("Payment & Settlement") }}</div>
						<div class="grid grid-cols-2 gap-2">
							<div v-for="box in settlementBoxes" :key="box.label">
								<div class="eam-label">{{ box.label }}</div>
								<div class="eam-readonly">{{ box.value }}</div>
							</div>
						</div>
						<div class="text-sm font-semibold text-green-700 mt-4 mb-2">
							{{ __("Expense Claims Against This Advance") }}
						</div>
						<div v-if="!ctx.claims?.length" class="text-sm text-gray-500">
							{{ __("No expense claim has settled this advance yet.") }}
						</div>
						<router-link
							v-for="c in ctx.claims"
							:key="c.name"
							:to="{ name: 'ExpenseClaimDetailView', params: { id: c.name } }"
							class="flex justify-between items-center border rounded-lg px-3 py-2 mb-2 text-sm"
						>
							<div>
								<div class="font-medium text-gray-900">{{ c.name }}</div>
								<div class="text-xs text-gray-500">
									{{ formatDate(c.posting_date) }} · {{ __(c.workflow_state || c.status || "") }}
								</div>
							</div>
							<span class="font-semibold">{{ money(c.allocated_amount) }}</span>
						</router-link>
					</section>

					<!-- 4. Attachments -->
					<section class="eam-card">
						<div class="eam-title">{{ __("Attachments (Supporting Documents)") }}</div>
						<p v-if="editing" class="text-xs text-gray-500 -mt-2 mb-2">
							{{ __("Attach quotations, estimates or other documents supporting the request (optional)") }}
						</p>
						<label
							v-if="editing"
							class="border border-dashed rounded-lg p-4 flex flex-col items-center gap-1 text-center"
						>
							<FeatherIcon name="upload-cloud" class="h-6 w-6 text-gray-600" />
							<span class="text-sm font-medium">{{ __("Upload files") }}</span>
							<span class="text-xs text-gray-500">{{ __("JPG, PNG, PDF (Max. 10MB each)") }}</span>
							<input
								type="file"
								multiple
								accept="image/*,.pdf"
								class="hidden"
								@change="uploadAttachments"
							/>
						</label>
						<div v-if="uploading" class="text-xs text-gray-500 mt-2">{{ __("Uploading...") }}</div>
						<div v-for="f in allAttachments" :key="f.name" class="flex items-center gap-2 text-sm mt-2">
							<FeatherIcon name="paperclip" class="h-4 w-4 text-gray-500" />
							<a :href="f.file_url" target="_blank" class="truncate grow">{{ f.file_name }}</a>
							<button v-if="f.pending" @click="removePending(f)">
								<FeatherIcon name="x" class="h-4 w-4 text-gray-500" />
							</button>
						</div>
						<div v-if="!editing && !allAttachments.length" class="text-sm text-gray-500 mt-2">
							{{ __("No attachments") }}
						</div>
					</section>

					<!-- Summary -->
					<section class="eam-card">
						<div class="eam-title">{{ __("Request Summary") }}</div>
						<div class="flex justify-between text-sm py-1">
							<span class="text-gray-600">{{ __("Approval Status") }}</span>
							<Badge :label="__(advance.state || 'Draft')" :theme="stateTheme(advance.state)" />
						</div>
						<template v-if="submitted">
							<div
								v-for="box in [{ label: __('Advance Amount'), value: money(advance.advance_amount) }, ...settlementBoxes.slice(0, 3)]"
								:key="box.label"
								class="flex justify-between text-sm py-1"
							>
								<span class="text-gray-600">{{ box.label }}</span><span>{{ box.value }}</span>
							</div>
						</template>
						<div class="flex justify-between text-sm pt-2 mt-1 border-t font-semibold text-green-700">
							<span>{{ submitted ? __("Balance to Settle") : __("Advance Amount") }}</span>
							<span>{{ money(submitted ? advance.pending_amount : advance.advance_amount) }}</span>
						</div>
					</section>

					<!-- Approval workflow -->
					<section class="eam-card">
						<div class="eam-title">{{ __("Approval Workflow") }}</div>
						<div v-if="!ctx.approval_levels?.length" class="text-sm text-gray-500">
							{{
								props.id
									? __("No approvers are set on this advance.")
									: __("No advance approver is set on the Employee record.")
							}}
						</div>
						<div v-for="(l, i) in ctx.approval_levels" :key="l.level" class="flex gap-3 relative pb-3">
							<div
								v-if="i < ctx.approval_levels.length - 1"
								class="absolute left-[9px] top-6 bottom-0 w-0.5 bg-gray-200"
							/>
							<div
								class="w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center text-white text-[10px]"
								:class="stepClass(l.status)"
							>
								<span v-if="['Approved', 'Paid'].includes(l.status)">✓</span>
							</div>
							<div class="grow min-w-0">
								<div class="flex justify-between items-center gap-2">
									<span class="text-sm font-semibold">
										{{ l.level === "Payment" ? __("Payment") : __("{0} Approval", [l.level]) }}
									</span>
									<Badge :label="__(l.status)" :theme="levelTheme(l.status)" />
								</div>
								<div class="text-xs text-gray-600">{{ l.approver || __("Not assigned") }}</div>
								<div v-if="l.by" class="text-xs text-gray-500">
									{{ __("by {0}", [l.by]) }} · {{ formatDateTime(l.time) }}
								</div>
							</div>
						</div>
					</section>

					<!-- Timeline -->
					<section v-if="ctx.timeline?.length" class="eam-card">
						<div class="eam-title">{{ __("Activity / Timeline") }}</div>
						<div class="border-l-2 border-gray-200 ml-1.5 pl-4 flex flex-col gap-3">
							<div v-for="(t, i) in ctx.timeline" :key="i" class="relative text-sm">
								<span
									class="absolute -left-[23px] top-1 w-3 h-3 rounded-full"
									:class="{
										'bg-green-600': t.status === 'done',
										'bg-red-500': t.status === 'rejected',
										'bg-white border-2 border-gray-400': t.status === 'pending',
									}"
								/>
								<div :class="t.status === 'pending' ? 'text-gray-500' : 'text-gray-900'">{{ t.title }}</div>
								<div v-if="t.time" class="text-xs text-gray-500">
									{{ formatDateTime(t.time) }}<span v-if="t.user"> · {{ __("by {0}", [t.user]) }}</span>
								</div>
							</div>
						</div>
					</section>

					<!-- Actions -->
					<div
						v-if="editing"
						class="flex flex-col gap-2 sticky bottom-0 -mx-3 px-3 pt-3 pb-4 bg-white border-t drop-shadow-xl rounded-t-lg z-40"
					>
						<Button
							size="lg"
							class="w-full !bg-green-700 !text-white"
							:loading="saving === 0"
							@click="save(0)"
						>
							{{ __("Save as Draft") }}
						</Button>
						<Button size="lg" variant="solid" class="w-full" :loading="saving === 1" @click="save(1)">
							{{ __("Submit for Approval") }}
						</Button>
						<p class="text-xs text-gray-500">
							{{ __("Note: You can save this request as draft and submit later.") }}
						</p>
					</div>
					<div
						v-else-if="ctx.transitions?.length"
						class="flex flex-col gap-2 sticky bottom-0 -mx-3 px-3 pt-3 pb-4 bg-white border-t drop-shadow-xl rounded-t-lg z-40"
					>
						<Button
							v-for="action in ctx.transitions"
							:key="action"
							size="lg"
							class="w-full"
							:variant="/reject/i.test(action) ? 'subtle' : 'solid'"
							:theme="/reject/i.test(action) ? 'red' : 'gray'"
							:loading="actionRunning === action"
							@click="confirmAction = action"
						>
							{{ __(action) }}
						</Button>
					</div>
					<div v-else class="pb-4" />
				</div>
			</div>

			<!-- Workflow action confirm -->
			<Dialog
				:modelValue="!!confirmAction"
				@update:modelValue="(v) => !v && (confirmAction = null)"
				:options="{ title: __('Confirm') }"
			>
				<template #body-content>
					<p class="text-sm">
						{{ __("Are you sure you want to {0} this advance?", [__(confirmAction || "").toLowerCase()]) }}
					</p>
				</template>
				<template #actions>
					<div class="flex gap-2">
						<Button class="grow" @click="confirmAction = null">{{ __("No") }}</Button>
						<Button class="grow" variant="solid" @click="runAction">{{ __("Yes") }}</Button>
					</div>
				</template>
			</Dialog>
		</ion-content>
	</ion-page>
</template>

<script setup>
import { IonPage, IonContent } from "@ionic/vue"
import { Badge, Button, Dialog, Dropdown, FeatherIcon, LoadingIndicator, call, toast } from "frappe-ui"
import { computed, inject, ref, watch } from "vue"
import { useRouter } from "vue-router"

import { formatCurrency } from "@/utils/formatters"
import { useDownloadPDF } from "@/utils/commonUtils"

const __ = inject("$translate")
const dayjs = inject("$dayjs")

const API = "hrms.hr.page.employee_advance_view.employee_advance_view"
const EMPTY = () => ({ purpose: "", advance_amount: null, state: "Draft" })

const props = defineProps({ id: { type: String, required: false } })
const router = useRouter()

const loading = ref(true)
const ctx = ref(null)
const advance = ref(EMPTY())
const pendingFiles = ref([])
const uploading = ref(false)
const saving = ref(null)
const actionRunning = ref(null)
const confirmAction = ref(null)

const editing = computed(() => !!ctx.value?.can_edit)
const submitted = computed(() => advance.value.docstatus === 1)
const employee = computed(() => ctx.value?.employee)
const currency = computed(() => advance.value.currency || employee.value?.currency)
const allAttachments = computed(() => [...(ctx.value?.attachments || []), ...pendingFiles.value])

const employeeRows = computed(() => {
	const e = employee.value || {}
	return [
		[__("Employee Name"), e.employee_name],
		[__("Employee Code"), e.name],
		[__("Designation"), e.designation],
		[__("Department"), e.department],
		[__("Branch"), e.branch],
		[__("Date of Joining"), formatDate(e.date_of_joining)],
		[__("Email ID"), e.email],
		[__("Mobile Number"), e.cell_number],
	]
})

const requestBoxes = computed(() => [
	{ label: __("Request Date"), value: formatDate(advance.value.posting_date) },
	{ label: __("Advance Amount"), value: money(advance.value.advance_amount) },
	{ label: __("Payment Status"), value: submitted.value ? __(advance.value.status) : __("Not Paid") },
	{ label: __("Requested By"), value: advance.value.owner_name },
])

const settlementBoxes = computed(() => [
	{ label: __("Paid Amount"), value: money(advance.value.paid_amount) },
	{ label: __("Claimed Amount"), value: money(advance.value.claimed_amount) },
	{ label: __("Returned Amount"), value: money(advance.value.return_amount) },
	{ label: __("Balance to Settle"), value: money(advance.value.pending_amount) },
])

function load() {
	loading.value = true
	return call(`${API}.get_advance_context`, { name: props.id || null })
		.then((data) => {
			ctx.value = data
			advance.value = data.advance ? JSON.parse(JSON.stringify(data.advance)) : EMPTY()
			pendingFiles.value = []
		})
		.catch((e) => showError(e))
		.finally(() => (loading.value = false))
}
watch(() => props.id, load, { immediate: true })

// ---------- helpers ----------
function money(value) {
	return formatCurrency(+value || 0, currency.value)
}
function formatDate(value) {
	return value ? dayjs(value).format("DD MMM YYYY") : ""
}
function formatDateTime(value) {
	return value ? dayjs(value).format("DD MMM YYYY, hh:mm A") : ""
}
function initials(name) {
	return (name || "?")
		.split(" ")
		.map((p) => p[0])
		.slice(0, 2)
		.join("")
		.toUpperCase()
}
function stripHtml(html) {
	const div = document.createElement("div")
	div.innerHTML = html || ""
	return div.textContent
}
function stateTheme(state) {
	return (
		{ Draft: "gray", Approved: "green", "Payment Completed": "blue", Rejected: "red", Cancelled: "red" }[
			state
		] || "orange"
	)
}
function levelTheme(status) {
	return { Approved: "green", Paid: "blue", Pending: "orange", Rejected: "red" }[status] || "gray"
}
function stepClass(status) {
	if (["Approved", "Paid"].includes(status)) return "bg-green-600 border-green-600"
	if (status === "Rejected") return "bg-red-500 border-red-500"
	if (status === "Pending") return "bg-white border-orange-500"
	return "bg-white border-gray-300"
}
function showError(e) {
	const message = e?.messages?.[0] || e?.message || __("Something went wrong")
	toast({
		title: __("Error"),
		text: stripHtml(message),
		icon: "alert-circle",
		position: "bottom-center",
		iconClasses: "text-red-500",
	})
}
function showSuccess(text) {
	toast({ title: __("Success"), text, icon: "check-circle", position: "bottom-center", iconClasses: "text-green-500" })
}

// ---------- print / download ----------
// same layout as this page (print format shipped with hrms)
const PRINT_FORMAT = "Employee Advance Page"
const { downloadPDF } = useDownloadPDF()
function printDoc() {
	const query = new URLSearchParams({ doctype: "Employee Advance", name: props.id, format: PRINT_FORMAT, trigger_print: 1 })
	if (!window.open(`/printview?${query}`, "_blank")) showError({ message: __("Please enable pop-ups") })
}
function downloadDoc() {
	downloadPDF({ doctype: "Employee Advance", docname: props.id, format: PRINT_FORMAT })
}

// ---------- files ----------
function readBase64(file) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve(reader.result.toString().split(",")[1])
		reader.onerror = reject
		reader.readAsDataURL(file)
	})
}
async function uploadFile(file, dt = null, dn = null, fieldname = null) {
	if (file.size > 10 * 1024 * 1024) throw new Error(__("{0} is larger than 10MB", [file.name]))
	const content = await readBase64(file)
	return call("hrms.api.upload_base64_file", { content, filename: file.name, dt, dn, fieldname })
}
async function uploadAttachments(event) {
	const files = [...event.target.files]
	event.target.value = ""
	uploading.value = true
	try {
		for (const file of files) {
			if (props.id) {
				const doc = await uploadFile(file, "Employee Advance", props.id)
				ctx.value.attachments = [...(ctx.value.attachments || []), doc]
			} else {
				const doc = await uploadFile(file)
				pendingFiles.value.push({ ...doc, pending: 1 })
			}
		}
	} catch (e) {
		showError(e)
	} finally {
		uploading.value = false
	}
}
function removePending(file) {
	pendingFiles.value = pendingFiles.value.filter((f) => f.name !== file.name)
}
async function changePhoto(event) {
	const file = event.target.files[0]
	event.target.value = ""
	if (!file) return
	try {
		const doc = await uploadFile(file, "Employee", employee.value.name, "image")
		await call("hrms.hr.page.expense_claim_view.expense_claim_view.set_employee_photo", {
			employee: employee.value.name,
			file_url: doc.file_url,
		})
		ctx.value.employee.image = doc.file_url
	} catch (e) {
		showError(e)
	}
}

// ---------- save / actions ----------
function validate() {
	const a = advance.value
	const missing = []
	if (!employee.value) missing.push(__("Employee"))
	if (!(+a.advance_amount > 0)) missing.push(__("Advance Amount"))
	if (!(a.purpose || "").trim()) missing.push(__("Purpose"))
	if (missing.length) {
		showError({ message: __("Please fill: {0}", [missing.join(", ")]) })
		return false
	}
	return true
}

async function save(submit) {
	if (!validate()) return
	const data = {
		name: props.id || null,
		employee: employee.value.name,
		purpose: advance.value.purpose,
		advance_amount: advance.value.advance_amount,
		attachments: pendingFiles.value.map((f) => f.name),
	}
	saving.value = submit
	try {
		const name = await call(`${API}.save_advance`, { data, submit })
		showSuccess(submit ? __("Submitted for approval") : __("Saved as draft"))
		if (name === props.id) await load()
		else router.replace({ name: "EmployeeAdvanceDetailView", params: { id: name } })
	} catch (e) {
		showError(e)
	} finally {
		saving.value = null
	}
}

async function runAction() {
	const action = confirmAction.value
	confirmAction.value = null
	actionRunning.value = action
	try {
		await call(`${API}.apply_advance_action`, { name: props.id, action })
		showSuccess(__("{0} done", [__(action)]))
		await load()
	} catch (e) {
		showError(e)
	} finally {
		actionRunning.value = null
	}
}
</script>

<style scoped>
.eam-card {
	@apply bg-white rounded-xl border border-gray-200 p-4;
}
.eam-title {
	@apply text-base font-semibold text-green-700 mb-3;
}
.eam-label {
	@apply block text-xs text-gray-700 mb-1;
}
.eam-reqd::after {
	content: " *";
	@apply text-red-500;
}
.eam-input {
	@apply w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-gray-500 focus:ring-0;
}
.eam-accent {
	@apply border-green-600;
}
.eam-readonly {
	@apply rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-900 break-words min-h-[36px];
}
</style>
