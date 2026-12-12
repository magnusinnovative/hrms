<template>
	<div class="flex flex-col h-full w-full">
		<div class="w-full h-full bg-white sm:w-96 flex flex-col">
			<!-- Header -->
			<header
				class="flex flex-row bg-white shadow-sm py-4 px-3 items-center sticky top-0 z-[1000]"
			>
				<Button variant="ghost" class="!pl-0 hover:bg-white" @click="router.back()">
					<FeatherIcon name="chevron-left" class="h-5 w-5" />
				</Button>
				<h2 class="grow text-center pr-8 text-xl font-semibold text-gray-900">
					{{ __("Attendance Request") }}
				</h2>
			</header>

			<div class="bg-white grow overflow-y-auto">
				<div class="flex flex-col gap-5 p-4">
					<!-- Info banner -->
					<div
						class="flex flex-row gap-3 items-start rounded-lg border border-red-100 bg-red-50 p-3"
					>
						<FeatherIcon name="info" class="h-4 w-4 mt-0.5 shrink-0 text-red-400" />
						<p class="text-sm leading-5 text-gray-700">
							{{
								__(
									"Attendance requests can only be made for past dates that are marked Absent, Half Day or Missing Out Punch."
								)
							}}
						</p>
					</div>

					<!-- Select Date -->
					<div class="flex flex-col gap-1.5">
						<span class="text-sm font-medium text-gray-800 after:content-['_*'] after:text-red-600">
							{{ __("Select Date") }}
						</span>
						<button
							type="button"
							class="flex flex-row items-center justify-between gap-2 w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-left text-base"
							@click="toggle('date')"
						>
							<span v-if="selectedRange" class="flex flex-row items-center gap-2 text-gray-900">
								<span class="flex flex-row gap-0.5 shrink-0">
									<span
										v-for="status in selectedRange.statuses"
										:key="status"
										class="h-2.5 w-2.5 rounded-full"
										:class="statusStyle(status).dot"
									/>
								</span>
								{{ rangeLabel(selectedRange) }}
							</span>
							<span v-else class="text-gray-500">{{ __("Choose a date") }}</span>
							<FeatherIcon
								:name="openDropdown === 'date' ? 'chevron-up' : 'chevron-down'"
								class="h-4 w-4 shrink-0 text-gray-700"
							/>
						</button>

						<div
							v-if="openDropdown === 'date'"
							class="flex flex-col rounded-md border border-gray-200 bg-white shadow-md max-h-72 overflow-y-auto"
						>
							<div
								v-if="eligibleDates.loading"
								class="flex flex-row gap-2 items-center justify-center p-4"
							>
								<LoadingIndicator class="w-3 h-3 text-gray-800" />
								<span class="text-sm text-gray-700">{{ __("Loading...") }}</span>
							</div>
							<div
								v-else-if="!eligibleDates.data?.length"
								class="p-4 text-sm text-center text-gray-600"
							>
								{{
									__("No Absent, Half Day or Missing Out Punch dates found in the last 60 days")
								}}
							</div>
							<button
								v-else
								v-for="item in eligibleDates.data"
								:key="item.value"
								type="button"
								class="flex flex-row items-center gap-3 px-4 py-3 text-left hover:bg-gray-50"
								:class="item.value === form.range ? 'bg-gray-100' : ''"
								@click="selectRange(item)"
							>
								<span class="flex flex-col gap-0.5 shrink-0">
									<span
										v-for="status in item.statuses"
										:key="status"
										class="h-2.5 w-2.5 rounded-full"
										:class="statusStyle(status).dot"
									/>
								</span>
								<span class="flex flex-col grow">
									<span class="text-base text-gray-900">{{ rangeLabel(item, true) }}</span>
									<span v-if="item.days > 1" class="text-xs text-gray-600">
										{{ __("{0} days", [item.days]) }}
									</span>
								</span>
								<span class="flex flex-col items-end text-sm text-right">
									<span
										v-for="status in item.statuses"
										:key="status"
										:class="statusStyle(status).text"
									>
										{{ __(status) }}
									</span>
								</span>
							</button>
						</div>

						<!-- pick a part of a multi day range -->
						<div v-if="selectedRange?.days > 1" class="grid grid-cols-2 gap-3 mt-1">
							<label class="flex flex-col gap-1">
								<span class="text-xs text-gray-600">{{ __("From Date") }}</span>
								<select
									v-model="form.from_date"
									class="w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
								>
									<option
										v-for="d in selectedRange.dates"
										:key="d.date"
										:value="d.date"
										:disabled="form.to_date && d.date > form.to_date"
									>
										{{ formatDate(d.date) }}
									</option>
								</select>
							</label>
							<label class="flex flex-col gap-1">
								<span class="text-xs text-gray-600">{{ __("To Date") }}</span>
								<select
									v-model="form.to_date"
									class="w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm"
								>
									<option
										v-for="d in selectedRange.dates"
										:key="d.date"
										:value="d.date"
										:disabled="form.from_date && d.date < form.from_date"
									>
										{{ formatDate(d.date) }}
									</option>
								</select>
							</label>
						</div>
					</div>

					<!-- Reason / Request Type -->
					<div class="flex flex-col gap-1.5">
						<span class="text-sm font-medium text-gray-800 after:content-['_*'] after:text-red-600">
							{{ __("Reason / Request Type") }}
						</span>
						<button
							type="button"
							class="flex flex-row items-center justify-between w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 text-left text-base"
							@click="toggle('reason')"
						>
							<span v-if="selectedReason" class="flex flex-row items-center gap-2 text-gray-900">
								<FeatherIcon
									:name="selectedReason.icon"
									class="h-4 w-4"
									:class="selectedReason.iconClass"
								/>
								{{ __(selectedReason.label) }}
							</span>
							<span v-else class="text-gray-500">{{ __("Select Reason") }}</span>
							<FeatherIcon
								:name="openDropdown === 'reason' ? 'chevron-up' : 'chevron-down'"
								class="h-4 w-4 text-gray-700"
							/>
						</button>

						<div
							v-if="openDropdown === 'reason'"
							class="flex flex-col divide-y rounded-md border border-gray-200 bg-white shadow-md"
						>
							<button
								v-for="option in reasonOptions"
								:key="option.value"
								type="button"
								class="flex flex-row items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white"
								:class="option.value === form.reason ? 'bg-gray-100' : ''"
								:disabled="isReasonDisabled(option)"
								@click="selectReason(option)"
							>
								<span
									class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
									:class="option.iconBg"
								>
									<FeatherIcon :name="option.icon" class="h-4 w-4" :class="option.iconClass" />
								</span>
								<span class="flex flex-col">
									<span class="text-base text-gray-900">{{ __(option.label) }}</span>
									<span class="text-xs text-gray-600">
										{{
											isReasonDisabled(option)
												? __("Selected date(s) already marked Half Day")
												: __(option.description)
										}}
									</span>
								</span>
							</button>
						</div>
					</div>

					<!-- Explanation -->
					<div class="flex flex-col gap-1.5">
						<span class="text-sm font-medium text-gray-800">
							{{ __("Explanation (Optional)") }}
						</span>
						<textarea
							v-model="form.explanation"
							rows="3"
							class="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-base placeholder-gray-500 focus:border-gray-500 focus:ring-0"
							:placeholder="__('Enter explanation')"
						/>
					</div>

					<!-- Approver -->
					<div class="flex flex-col gap-1.5">
						<span class="text-sm font-medium text-gray-800 after:content-['_*'] after:text-red-600">
							{{ __("Attendance Request Approver") }}
						</span>
						<Link
							doctype="User"
							:modelValue="form.approver"
							:placeholder="__('Select Approver')"
							@update:modelValue="(v) => (form.approver = v)"
						/>
					</div>
				</div>
			</div>

			<!-- Submit -->
			<div
				class="px-4 pt-4 pb-4 standalone:pb-safe-bottom sm:w-96 bg-white sticky bottom-0 w-full drop-shadow-xl z-40 border-t rounded-t-lg"
			>
				<ErrorMessage class="mb-2" :message="errorMessage || insertRequest.error" />
				<Button
					variant="solid"
					class="w-full rounded py-5 text-base"
					:loading="insertRequest.loading"
					@click="submitRequest"
				>
					{{ __("Submit Request") }}
				</Button>
			</div>
		</div>
	</div>
</template>

<script setup>
import { computed, inject, reactive, ref, watch } from "vue"
import { useRouter } from "vue-router"
import { ErrorMessage, FeatherIcon, LoadingIndicator, createResource, toast } from "frappe-ui"

import Link from "@/components/Link.vue"
import dayjs from "@/utils/dayjs"

const employee = inject("$employee")
const __ = inject("$translate")
const router = useRouter()

const reasonOptions = [
	{
		value: "On Duty",
		label: "On Duty",
		description: "Mark the selected date(s) as full day (On Duty)",
		icon: "briefcase",
		iconBg: "bg-green-100",
		iconClass: "text-green-600",
	},
	{
		value: "Half Day",
		label: "Half Day",
		description: "Mark the selected date(s) as Half Day",
		icon: "clock",
		iconBg: "bg-yellow-100",
		iconClass: "text-yellow-600",
	},
]

const STATUS_STYLES = {
	Absent: { dot: "bg-red-300", text: "text-red-600" },
	"Half Day": { dot: "bg-yellow-400", text: "text-yellow-600" },
	"Missing Out Punch": { dot: "bg-orange-400", text: "text-orange-600" },
}

const form = reactive({
	range: null,
	from_date: null,
	to_date: null,
	reason: null,
	explanation: "",
	approver: "",
})
const openDropdown = ref(null)
const errorMessage = ref("")

const selectedRange = computed(() => eligibleDates.data?.find((r) => r.value === form.range))
// dates of the selected range that fall between the chosen From Date and To Date
const requestedDates = computed(
	() =>
		selectedRange.value?.dates.filter(
			(d) => d.date >= form.from_date && d.date <= form.to_date
		) || []
)
const selectedReason = computed(() => reasonOptions.find((o) => o.value === form.reason))

const eligibleDates = createResource({
	url: "hrms.hr.doctype.attendance_request.attendance_request.get_absent_dates",
})

const approver = createResource({
	url: "frappe.client.get_value",
	onSuccess(data) {
		const value = data?.custom_attendance_request_approver
		if (value && !form.approver) form.approver = value
	},
})

const insertRequest = createResource({
	url: "frappe.client.insert",
	onSuccess(doc) {
		toast({
			title: __("Success"),
			text: __("{0} created successfully!", [__("Attendance Request")]),
			icon: "check-circle",
			position: "bottom-center",
			iconClasses: "text-green-500",
		})
		router.replace({ name: "AttendanceRequestDetailView", params: { id: doc.name } })
	},
})

watch(
	() => employee?.data?.name,
	(employee_id) => {
		if (!employee_id) return
		eligibleDates.submit({ employee: employee_id })
		approver.submit({
			doctype: "Employee",
			filters: { name: employee_id },
			fieldname: "custom_attendance_request_approver",
		})
	},
	{ immediate: true }
)

function toggle(name) {
	openDropdown.value = openDropdown.value === name ? null : name
}

// dates already marked Half Day cannot be requested as Half Day again (status would not change)
function isReasonDisabled(option) {
	const dates = requestedDates.value
	return option.value === "Half Day" && dates.length > 0 && dates.every((d) => d.status === "Half Day")
}

watch(requestedDates, () => {
	if (form.reason && isReasonDisabled({ value: form.reason })) form.reason = null
})

function selectRange(item) {
	form.range = item.value
	form.from_date = item.from_date
	form.to_date = item.to_date
	openDropdown.value = null
	errorMessage.value = ""
}

function selectReason(option) {
	form.reason = option.value
	openDropdown.value = null
	errorMessage.value = ""
}

function formatDate(date) {
	return dayjs(date).format("DD MMM YYYY (ddd)")
}

// fullRange: label of the whole range instead of the chosen From Date - To Date
function rangeLabel(range, fullRange = false) {
	const chosen = !fullRange && range === selectedRange.value
	const from = chosen ? form.from_date : range.from_date
	const to = chosen ? form.to_date : range.to_date
	return from === to ? formatDate(from) : `${formatDate(from)} - ${formatDate(to)}`
}

function statusStyle(status) {
	return STATUS_STYLES[status] || { dot: "bg-gray-400", text: "text-gray-600" }
}

function submitRequest() {
	const missing = []
	if (!form.range) missing.push(__("Select Date"))
	if (!form.reason) missing.push(__("Reason / Request Type"))
	if (!form.approver) missing.push(__("Attendance Request Approver"))

	if (missing.length) {
		errorMessage.value =
			missing.length > 1
				? __("{0} fields are mandatory", [missing.join(", ")])
				: __("{0} field is mandatory", [missing[0]])
		return
	}
	errorMessage.value = ""

	const isHalfDay = form.reason === "Half Day"
	insertRequest.submit({
		doc: {
			doctype: "Attendance Request",
			employee: employee.data.name,
			from_date: form.from_date,
			to_date: form.to_date,
			reason: form.reason,
			half_day: isHalfDay ? 1 : 0,
			half_day_date: isHalfDay ? form.from_date : null,
			explanation: form.explanation,
			custom_attendance_request_approver: form.approver,
		},
	})
}
</script>
