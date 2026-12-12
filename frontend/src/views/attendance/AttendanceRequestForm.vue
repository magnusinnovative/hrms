<template>
	<ion-page>
		<ion-content :fullscreen="true">
			<!-- New request: pick a past Absent / Half Day / Missing Out Punch date -->
			<NewAttendanceRequest v-if="!props.id" />

			<!-- Existing request -->
			<FormView
				v-else-if="formFields.data"
				doctype="Attendance Request"
				v-model="attendanceRequest"
				:isSubmittable="true"
				:fields="formFields.data"
				:id="props.id"
				@validateForm="validateForm"
			/>
		</ion-content>
	</ion-page>
</template>

<script setup>
import { IonPage, IonContent } from "@ionic/vue"
import { createResource } from "frappe-ui"
import { ref, watch, inject } from "vue"

import FormView from "@/components/FormView.vue"
import NewAttendanceRequest from "@/components/NewAttendanceRequest.vue"

const employee = inject("$employee")
const __ = inject("$translate")

const props = defineProps({
	id: {
		type: String,
		required: false,
	},
})

const attendanceRequest = ref({})
const formFields = createResource({
	url: "hrms.api.get_doctype_fields",
	params: {
		doctype: "Attendance Request",
	},
	auto: Boolean(props.id),

	transform(data) {
		// the absent date picker is only meant for new requests
		return data.filter((field) => field.fieldname !== "absent_dates")
	},
})

watch(
	() => attendanceRequest.value.employee,
	(employee_id) => {
		// make the form read-only if the request belongs to another employee
		if (employee_id && employee_id !== employee.data?.name) {
			setFormReadOnly()
		}
	}
)

watch(
	() => [attendanceRequest.value.from_date, attendanceRequest.value.to_date],
	([from_date, to_date]) => {
		validateDates(from_date, to_date)
	}
)

watch(
	() => attendanceRequest.value.half_day,
	(half_day) => {
		const half_day_date = formFields.data?.find((field) => field.fieldname === "half_day_date")
		if (half_day_date) {
			half_day_date.hidden = !half_day
		}
	}
)

function setFormReadOnly() {
	formFields.data?.forEach((field) => (field.read_only = true))
}

function validateDates(from_date, to_date) {
	if (!(from_date && to_date)) return

	const from_date_field = formFields.data?.find((field) => field.fieldname === "from_date")
	if (from_date_field) {
		from_date_field.error_message =
			from_date > to_date ? __("To Date cannot be before From Date") : ""
	}
}

function validateForm() {
	// keep the approver from the Employee if it was cleared on an existing request
	if (!attendanceRequest.value.custom_attendance_request_approver && attendanceRequest.value.employee) {
		createResource({
			url: "frappe.client.get_value",
			params: {
				doctype: "Employee",
				filters: { name: attendanceRequest.value.employee },
				fieldname: "custom_attendance_request_approver",
			},
			auto: true,
			onSuccess(data) {
				if (data?.custom_attendance_request_approver) {
					attendanceRequest.value.custom_attendance_request_approver =
						data.custom_attendance_request_approver
				}
			},
		})
	}
}
</script>
