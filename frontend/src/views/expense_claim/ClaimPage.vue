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
						{{ props.id ? __("Expense Claim") : __("New Expense Claim") }}
					</h2>
					<Badge
						v-if="props.id && claim"
						:label="__(claim.state)"
						:theme="stateTheme(claim.state)"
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
					<section class="ecm-card">
						<div class="ecm-title">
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
								<div class="ecm-label">{{ box.label }}</div>
								<div class="ecm-readonly">{{ box.value || "-" }}</div>
								<div v-if="box.help" class="text-xs text-gray-500 mt-0.5">{{ box.help }}</div>
							</div>
						</div>
					</section>

					<!-- 2. Claim type -->
					<section v-if="editing" class="ecm-card">
						<label class="ecm-label ecm-reqd">{{ __("Claim Type") }}</label>
						<select v-model="claim.claim_type" class="ecm-input ecm-accent" @change="onClaimTypeChange">
							<option value="">{{ __("Select Claim Type") }}</option>
							<option v-for="t in CLAIM_TYPES" :key="t" :value="t">{{ __(t) }}</option>
						</select>
					</section>

					<!-- 3. Details (Expense Category, sub type and travel details are picked on each item) -->
					<section v-if="claim.claim_type || !editing" class="ecm-card">
						<div class="ecm-title">
							{{ claim.claim_type ? __("{0} Details", [__(claim.claim_type)]) : __("Expense Details") }}
						</div>
						<template v-if="editing">
							<p v-if="!categoryOptions.length" class="text-xs text-orange-700 bg-orange-50 rounded p-2 mb-3">
								{{ __("No Expense Claim Type is set up for {0}.", [__(claim.claim_type)]) }}
							</p>
							<!-- Company Expense: category / sub type on the claim; Personal Expense: on each item -->
							<template v-if="isCompany">
								<label class="ecm-label ecm-reqd">{{ __("Expense Category") }}</label>
								<select v-model="claim.expense_category" class="ecm-input" @change="onCategoryChange">
									<option value="">{{ __("Select Expense Category") }}</option>
									<option v-for="c in categoryOptions" :key="c.name" :value="c.name">{{ __(c.name) }}</option>
								</select>
								<template v-if="category?.sub_types?.length">
									<label class="ecm-label ecm-reqd mt-3">{{ __(category.sub_type_label || "Sub Type") }}</label>
									<select v-model="claim.expense_sub_type" class="ecm-input" @change="onSubTypeChange">
										<option value="">{{ __("Select {0}", [__(category.sub_type_label || "Sub Type")]) }}</option>
										<option v-for="s in category.sub_types" :key="s" :value="s">{{ __(s) }}</option>
									</select>
								</template>
							</template>
							<p v-else class="text-xs text-gray-500 -mt-2 mb-3">
								{{ __("Add each expense below as an Expense Item and pick its Expense Category there.") }}
							</p>
						</template>
						<div v-else-if="isCompany" class="grid grid-cols-2 gap-2">
							<div>
								<div class="ecm-label">{{ __("Expense Category") }}</div>
								<div class="ecm-readonly">{{ claim.expense_category || "-" }}</div>
							</div>
							<div v-if="claim.expense_sub_type">
								<div class="ecm-label">{{ __(category?.sub_type_label || "Sub Type") }}</div>
								<div class="ecm-readonly">{{ claim.expense_sub_type }}</div>
							</div>
						</div>

						<!-- Student details -->
						<div v-if="showStudent" class="border rounded-lg p-3 mt-3">
							<div class="text-sm font-semibold text-green-700 mb-2">{{ __("Student Details") }}</div>
							<div v-for="f in STUDENT_FIELDS" :key="f.fieldname" class="mb-2">
								<label class="ecm-label" :class="{ 'ecm-reqd': f.reqd && editing }">{{ f.label }}</label>
								<input
									v-if="editing"
									v-model="claim[f.fieldname]"
									:type="f.type || 'text'"
									:placeholder="f.placeholder"
									class="ecm-input"
									:min="f.type === 'number' ? 0 : undefined"
								/>
								<div v-else class="ecm-readonly">{{ displayStudent(f) }}</div>
								<div v-if="f.help && editing" class="text-xs text-green-700 mt-0.5">{{ f.help }}</div>
							</div>
							<label class="ecm-label" :class="{ 'ecm-reqd': editing }">{{ __("Reason for Cancellation") }}</label>
							<template v-if="editing">
								<textarea
									v-model="claim.reason_for_cancellation"
									rows="3"
									maxlength="500"
									class="ecm-input"
									:placeholder="__('Enter reason for cancellation')"
								/>
								<div class="text-xs text-gray-500 text-right">
									{{ (claim.reason_for_cancellation || "").length }} / 500
								</div>
							</template>
							<div v-else class="ecm-readonly">{{ claim.reason_for_cancellation || "-" }}</div>
						</div>

						<label class="ecm-label mt-3" :class="{ 'ecm-reqd': editing }">{{ __("Description") }}</label>
						<template v-if="editing">
							<textarea
								v-model="claim.claim_description"
								rows="3"
								class="ecm-input"
								:placeholder="__('Enter description')"
							/>
							<div class="text-xs text-gray-500">{{ __("Description is mandatory") }}</div>
						</template>
						<div v-else class="ecm-readonly">{{ claim.claim_description || "-" }}</div>
					</section>

					<!-- 4. Expense items -->
					<section class="ecm-card">
						<div class="ecm-title">{{ editing ? __("Expense Items") : __("Expense Details") }}</div>

						<div v-if="!claim.expenses?.length" class="flex flex-col items-center text-gray-500 py-6 gap-1">
							<FeatherIcon name="file-text" class="h-6 w-6" />
							<div class="text-sm">{{ __("No expense items added") }}</div>
							<div class="text-xs">{{ __('Click "Add Expense Item" to add your expenses') }}</div>
						</div>

						<div v-for="(row, idx) in claim.expenses" :key="idx" class="border rounded-lg p-3 mb-2">
							<div class="flex justify-between items-start gap-2">
								<div class="min-w-0">
									<div class="text-sm font-medium text-gray-900 break-words">
										{{ idx + 1 }}. {{ stripHtml(row.description) }}
									</div>
									<div class="text-xs text-gray-500 mt-0.5">
										{{ formatDate(row.expense_date) }} · {{ row.expense_type }}
										<span v-if="row.expense_sub_type"> · {{ row.expense_sub_type }}</span>
									</div>
									<div v-if="row.mode_of_travel || +row.distance_km" class="text-xs text-gray-500">
										{{ __("Mode of Travel") }}: {{ row.mode_of_travel ? __(row.mode_of_travel) : "-" }}
										<span v-if="+row.distance_km"> · {{ +row.distance_km }} KM</span>
									</div>
									<div v-if="row.payment_to || row.payment_mode" class="text-xs text-gray-500">
										{{ __("Payment To") }}: {{ row.payment_to || "-" }}
										<span v-if="row.payment_mode"> · {{ __(row.payment_mode) }}</span>
									</div>
									<div v-if="billsOf(row).length" class="flex flex-wrap gap-x-3 mt-1">
										<a
											v-for="(url, b) in billsOf(row)"
											:key="url"
											:href="url"
											target="_blank"
											class="text-xs text-green-700 inline-flex items-center gap-1"
										>
											<FeatherIcon name="paperclip" class="h-3 w-3" />
											{{ billsOf(row).length > 1 ? __("Bill {0}", [b + 1]) : __("Bill / Receipt") }}
										</a>
									</div>
								</div>
								<div class="text-right shrink-0">
									<div class="text-sm font-semibold">{{ money(row.amount) }}</div>
									<Badge
										v-if="!editing"
										:label="rowStatus(row).label"
										:theme="rowStatus(row).theme"
										class="mt-1"
									/>
								</div>
							</div>

							<div v-if="editing" class="flex gap-2 mt-2 justify-end">
								<Button size="sm" variant="subtle" @click="openItem(idx)">
									<FeatherIcon name="edit-2" class="h-3.5 w-3.5" />
								</Button>
								<Button size="sm" variant="subtle" @click="claim.expenses.splice(idx, 1)">
									<FeatherIcon name="trash-2" class="h-3.5 w-3.5" />
								</Button>
							</div>

							<div v-else class="grid grid-cols-2 gap-2 mt-2">
								<div>
									<div class="ecm-label">{{ __("Approved Amount") }}</div>
									<input
										v-if="reviewing"
										v-model.number="row.sanctioned_amount"
										type="number"
										min="0"
										:max="row.amount"
										class="ecm-input text-right"
										@change="row.sanctioned_amount = Math.min(Math.max(+row.sanctioned_amount || 0, 0), +row.amount)"
									/>
									<div v-else class="ecm-readonly text-right">{{ money(row.sanctioned_amount) }}</div>
								</div>
								<div>
									<div class="ecm-label">{{ __("Remark") }}</div>
									<input
										v-if="reviewing"
										v-model="row.approver_remark"
										class="ecm-input"
										:placeholder="__('Remark')"
									/>
									<div v-else class="ecm-readonly">{{ row.approver_remark || "-" }}</div>
								</div>
							</div>
						</div>

						<div v-if="claim.expenses?.length" class="flex justify-between text-sm pt-1">
							<span>{{ __("Total Items") }}: <b>{{ claim.expenses.length }}</b></span>
							<span>{{ __("Total") }}: <b>{{ money(totalClaimed) }}</b></span>
						</div>
						<div v-if="!editing && claim.expenses?.length" class="flex justify-end text-sm">
							<span>{{ __("Total Approved") }}: <b>{{ money(totalApproved) }}</b></span>
						</div>

						<Button
							v-if="editing"
							class="w-full mt-3 !text-green-700 !border-green-600"
							variant="outline"
							@click="openItem()"
						>
							<template #prefix><FeatherIcon name="plus" class="h-4 w-4" /></template>
							{{ __("Add Expense Item") }}
						</Button>
					</section>

					<!-- Taxes / advances (read only) -->
					<section v-if="!editing && (claim.taxes?.length || claim.advances?.length)" class="ecm-card">
						<template v-if="claim.taxes?.length">
							<div class="ecm-title">{{ __("Taxes & Charges") }}</div>
							<div v-for="t in claim.taxes" :key="t.name" class="flex justify-between text-sm py-1">
								<span>{{ t.description || t.account_head }}</span><span>{{ money(t.tax_amount) }}</span>
							</div>
						</template>
						<template v-if="claim.advances?.length">
							<div class="ecm-title mt-2">{{ __("Advance Payments") }}</div>
							<div v-for="a in claim.advances" :key="a.name" class="flex justify-between text-sm py-1">
								<span>{{ a.employee_advance }}</span><span>{{ money(a.allocated_amount) }}</span>
							</div>
						</template>
					</section>

					<!-- 5. Attachments -->
					<section class="ecm-card">
						<div class="ecm-title">{{ __("Attachments (Supporting Documents)") }}</div>
						<p v-if="editing" class="text-xs text-gray-500 -mt-2 mb-2">
							{{ __("Upload invoices, bills or other documents (optional)") }}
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
					<section class="ecm-card">
						<div class="ecm-title">{{ __("Request Summary") }}</div>
						<div class="flex justify-between text-sm py-1">
							<span class="text-gray-600">{{ __("Approval Status") }}</span>
							<Badge :label="__(claim.state || 'Draft')" :theme="stateTheme(claim.state)" />
						</div>
						<div class="flex justify-between text-sm py-1">
							<span class="text-gray-600">{{ __("Total Expenses") }}</span><span>{{ money(totalClaimed) }}</span>
						</div>
						<div class="flex justify-between text-sm py-1">
							<span class="text-gray-600">{{ __("Total Tax") }}</span>
							<span>{{ money(claim.total_taxes_and_charges || 0) }}</span>
						</div>
						<div v-if="!editing" class="flex justify-between text-sm py-1">
							<span class="text-gray-600">{{ __("Approved Amount") }}</span>
							<span>{{ money(claim.total_sanctioned_amount) }}</span>
						</div>
						<div class="flex justify-between text-sm pt-2 mt-1 border-t font-semibold text-green-700">
							<span>{{ __("Total Amount") }}</span>
							<span>{{ money(editing ? totalClaimed : claim.grand_total) }}</span>
						</div>
					</section>

					<!-- Approval workflow -->
					<section class="ecm-card">
						<div class="ecm-title">{{ __("Approval Workflow") }}</div>
						<div v-if="!ctx.approval_levels?.length" class="text-sm text-gray-500">
							{{ __("No expense approvers are set on the Employee record.") }}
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
					<section v-if="ctx.timeline?.length" class="ecm-card">
						<div class="ecm-title">{{ __("Activity / Timeline") }}</div>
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
							{{ __("Note: You can save this claim as draft and submit later.") }}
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
				</div>
			</div>

			<!-- Expense item dialog -->
			<Dialog
				v-model="itemDialog.show"
				:options="{ title: itemDialog.idx === null ? __('Add Expense Item') : __('Edit Expense Item') }"
			>
				<template #body-content>
					<div class="flex flex-col gap-3">
						<div>
							<label class="ecm-label ecm-reqd">{{ __("Expense Date") }}</label>
							<input v-model="itemDialog.row.expense_date" type="date" class="ecm-input" />
						</div>
						<div>
							<label class="ecm-label ecm-reqd">{{ __("Expense Category") }}</label>
							<select
								v-model="itemDialog.row.expense_type"
								class="ecm-input"
								@change="itemDialog.row.expense_sub_type = ''"
							>
								<option value="">{{ __("Select Expense Category") }}</option>
								<option v-for="c in categoryOptions" :key="c.name" :value="c.name">{{ __(c.name) }}</option>
							</select>
						</div>
						<div v-if="itemCategory?.sub_types?.length">
							<label class="ecm-label ecm-reqd">{{ __(itemCategory.sub_type_label || "Sub Type") }}</label>
							<select v-model="itemDialog.row.expense_sub_type" class="ecm-input">
								<option value="">{{ __("Select") }}</option>
								<option v-for="s in itemCategory.sub_types" :key="s" :value="s">{{ __(s) }}</option>
							</select>
						</div>
						<template v-if="itemNeedsTravel">
							<div>
								<label class="ecm-label ecm-reqd">{{ __("Mode of Travel") }}</label>
								<select v-model="itemDialog.row.mode_of_travel" class="ecm-input">
									<option value="">{{ __("Select") }}</option>
									<option v-for="m in TRAVEL_MODES" :key="m" :value="m">{{ __(m) }}</option>
								</select>
							</div>
							<div>
								<label class="ecm-label">{{ __("KM Travelled") }}</label>
								<input
									v-model.number="itemDialog.row.distance_km"
									type="number"
									min="0"
									step="0.1"
									class="ecm-input"
								/>
							</div>
						</template>
						<div>
							<label class="ecm-label ecm-reqd">{{ __("Description") }}</label>
							<textarea v-model="itemDialog.row.description" rows="2" class="ecm-input" />
						</div>
						<template v-if="isCompany">
							<div>
								<label class="ecm-label ecm-reqd">{{ __("Payment To") }}</label>
								<input v-model="itemDialog.row.payment_to" class="ecm-input" />
							</div>
							<div>
								<label class="ecm-label ecm-reqd">{{ __("Cash or Bank") }}</label>
								<select v-model="itemDialog.row.payment_mode" class="ecm-input">
									<option value="">{{ __("Select") }}</option>
									<option value="Cash">{{ __("Cash") }}</option>
									<option value="Bank">{{ __("Bank") }}</option>
								</select>
							</div>
						</template>
						<div>
							<label class="ecm-label ecm-reqd">{{ __("Amount ({0})", [currency]) }}</label>
							<input v-model.number="itemDialog.row.amount" type="number" min="0" class="ecm-input" />
						</div>
						<div>
							<label class="ecm-label">{{ __("Bills / Receipts") }}</label>
							<div
								v-for="(url, b) in itemDialog.bills"
								:key="url"
								class="flex items-center gap-2 text-sm mb-1.5 bg-gray-50 rounded px-2 py-1.5"
							>
								<FeatherIcon name="paperclip" class="h-4 w-4 shrink-0" />
								<a :href="url" target="_blank" class="truncate grow">{{ fileName(url) }}</a>
								<button @click="itemDialog.bills.splice(b, 1)">
									<FeatherIcon name="x" class="h-4 w-4" />
								</button>
							</div>
							<label class="ecm-input flex items-center gap-2 text-gray-600">
								<FeatherIcon name="upload" class="h-4 w-4" />
								{{
									uploading
										? __("Uploading...")
										: itemDialog.bills.length
										? __("Add more bills")
										: __("Attach bills")
								}}
								<input type="file" accept="image/*,.pdf" multiple class="hidden" @change="uploadBill" />
							</label>
							<div class="text-xs text-gray-500 mt-1">
								{{ __("You can attach more than one bill (images or PDF).") }}
							</div>
						</div>
						<ErrorMessage :message="itemDialog.error" />
					</div>
				</template>
				<template #actions>
					<Button variant="solid" class="w-full" @click="saveItem">
						{{ itemDialog.idx === null ? __("Add") : __("Update") }}
					</Button>
				</template>
			</Dialog>

			<!-- Workflow action confirm -->
			<Dialog
				:modelValue="!!confirmAction"
				@update:modelValue="(v) => !v && (confirmAction = null)"
				:options="{ title: __('Confirm') }"
			>
				<template #body-content>
					<p class="text-sm">
						{{ __("Are you sure you want to {0} this claim?", [__(confirmAction || "").toLowerCase()]) }}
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
import { Badge, Button, Dialog, Dropdown, ErrorMessage, FeatherIcon, LoadingIndicator, call, toast } from "frappe-ui"
import { computed, inject, reactive, ref, watch } from "vue"
import { useRouter } from "vue-router"

import { formatCurrency } from "@/utils/formatters"
import { useDownloadPDF } from "@/utils/commonUtils"

const __ = inject("$translate")

const API = "hrms.hr.page.expense_claim_view.expense_claim_view"
const CLAIM_TYPES = ["Company Expense", "Personal Expense"]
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
]

const props = defineProps({ id: { type: String, required: false } })
const router = useRouter()
const dayjs = inject("$dayjs")

const loading = ref(true)
const ctx = ref(null)
const claim = ref({ claim_type: "", expenses: [], state: "Draft" })
const pendingFiles = ref([])
const uploading = ref(false)
const saving = ref(null)
const actionRunning = ref(null)
const confirmAction = ref(null)
const itemDialog = reactive({ show: false, idx: null, row: {}, bills: [], error: "" })

const editing = computed(() => !!ctx.value?.can_edit)
const reviewing = computed(() => !!ctx.value?.can_review)
const employee = computed(() => ctx.value?.employee)
const currency = computed(() => claim.value.currency || employee.value?.currency)
const isCompany = computed(() => claim.value.claim_type === "Company Expense")
// Company Expense only: the claim's own Expense Category (default for its items)
const category = computed(() =>
	isCompany.value ? ctx.value?.categories.find((c) => c.name === claim.value.expense_category) : null
)
const categoryOptions = computed(() =>
	(ctx.value?.categories || []).filter((c) => c.claim_category === claim.value.claim_type)
)
const findCategory = (name) => ctx.value?.categories.find((c) => c.name === name)
const itemCategory = computed(() => findCategory(itemDialog.row.expense_type))
const TRAVEL_MODES = ["Bike", "Car", "Other"]
const needsTravel = (categoryName, subType) =>
	Boolean(subType && findCategory(categoryName)?.travel_detail_sub_types?.includes(subType))
const itemNeedsTravel = computed(() =>
	needsTravel(itemDialog.row.expense_type, itemDialog.row.expense_sub_type)
)
// Bills of an item: `bill_attachments` holds one file URL per line.
function billsOf(row) {
	const bills = (row.bill_attachments || "")
		.split("\n")
		.map((b) => b.trim())
		.filter(Boolean)
	if (!bills.length && row.bill_attachment) bills.push(row.bill_attachment)
	return bills
}
const fileName = (url) => decodeURIComponent(url.split("/").pop())
// student details are needed when the claim or any item uses such a category; only categories
// of the selected claim type count, so an item left over from another claim type never shows them
const showStudent = computed(() => {
	if (!editing.value) return !!claim.value.requires_student_details
	const names = (claim.value.expenses || []).map((r) => r.expense_type)
	if (isCompany.value) names.push(claim.value.expense_category)
	return names.some((n) => {
		const c = findCategory(n)
		return c?.requires_student_details && c.claim_category === claim.value.claim_type
	})
})
const totalClaimed = computed(() => (claim.value.expenses || []).reduce((s, r) => s + (+r.amount || 0), 0))
const totalApproved = computed(() =>
	(claim.value.expenses || []).reduce((s, r) => s + (+r.sanctioned_amount || 0), 0)
)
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
	{ label: __("Expense Claim Date"), value: formatDate(claim.value.posting_date) },
	{
		label: __("Expected Approval Date"),
		value: formatDate(claim.value.expected_approval_date),
		help: __("(Auto-calculated: +3 days)"),
	},
	{ label: __("Total Claim Amount"), value: money(claim.value.total_claimed_amount) },
	{ label: __("Claim Type"), value: __(claim.value.claim_type || "-") },
])

function load() {
	loading.value = true
	return call(`${API}.get_claim_context`, { name: props.id || null })
		.then((data) => {
			ctx.value = data
			claim.value = data.claim
				? JSON.parse(JSON.stringify(data.claim))
				: { claim_type: "", expenses: [], state: "Draft" }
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
function displayStudent(f) {
	const v = claim.value[f.fieldname]
	if (f.type === "number") return money(v)
	if (f.type === "date") return formatDate(v) || "-"
	return v || "-"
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
function rowStatus(row) {
	if (claim.value.state === "Rejected") return { label: __("Rejected"), theme: "red" }
	if (!["Approved", "Payment Completed"].includes(claim.value.state))
		return { label: __("Pending"), theme: "orange" }
	const s = +row.sanctioned_amount || 0
	if (s <= 0) return { label: __("Rejected"), theme: "red" }
	if (s < +row.amount) return { label: __("Partial"), theme: "orange" }
	return { label: __("Approved"), theme: "green" }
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

// ---------- field changes ----------
function onClaimTypeChange() {
	claim.value.expense_category = ""
	claim.value.expense_sub_type = ""
	// drop expense items whose category does not belong to the new claim type
	const expenses = claim.value.expenses || []
	const kept = expenses.filter((r) => findCategory(r.expense_type)?.claim_category === claim.value.claim_type)
	if (kept.length !== expenses.length) {
		claim.value.expenses = kept
		toast({
			title: __("Expense items removed"),
			text: __("{0} expense item(s) of another claim type were removed", [expenses.length - kept.length]),
			icon: "alert-circle",
			position: "bottom-center",
			iconClasses: "text-orange-500",
		})
	}
}

// ---------- print / download ----------
// same layout as this page (print format shipped with hrms)
const PRINT_FORMAT = "Expense Claim Page"
const { downloadPDF } = useDownloadPDF()
function printDoc() {
	const query = new URLSearchParams({ doctype: "Expense Claim", name: props.id, format: PRINT_FORMAT, trigger_print: 1 })
	if (!window.open(`/printview?${query}`, "_blank")) showError({ message: __("Please enable pop-ups") })
}
function downloadDoc() {
	downloadPDF({ doctype: "Expense Claim", docname: props.id, format: PRINT_FORMAT })
}

function onCategoryChange() {
	claim.value.expense_sub_type = ""
}
function onSubTypeChange() {
	claim.value.expenses.forEach((r) => {
		if (r.expense_type === claim.value.expense_category && !r.expense_sub_type)
			r.expense_sub_type = claim.value.expense_sub_type
	})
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
				const doc = await uploadFile(file, "Expense Claim", props.id)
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
async function uploadBill(event) {
	const files = [...event.target.files]
	event.target.value = ""
	if (!files.length) return
	uploading.value = true
	try {
		for (const file of files) {
			const doc = await uploadFile(file)
			if (!itemDialog.bills.includes(doc.file_url)) itemDialog.bills.push(doc.file_url)
		}
	} catch (e) {
		showError(e)
	} finally {
		uploading.value = false
	}
}
async function changePhoto(event) {
	const file = event.target.files[0]
	event.target.value = ""
	if (!file) return
	try {
		const doc = await uploadFile(file, "Employee", employee.value.name, "image")
		await call(`${API}.set_employee_photo`, { employee: employee.value.name, file_url: doc.file_url })
		ctx.value.employee.image = doc.file_url
	} catch (e) {
		showError(e)
	}
}

// ---------- items ----------
function openItem(idx = null) {
	if (!claim.value.claim_type) {
		showError({ message: __("Select the Claim Type first") })
		return
	}
	if (isCompany.value && !claim.value.expense_category) {
		showError({ message: __("Select the Expense Category first") })
		return
	}
	const row = idx === null ? {} : claim.value.expenses[idx]
	itemDialog.idx = idx
	itemDialog.error = ""
	itemDialog.row = {
		expense_date: dayjs().format("YYYY-MM-DD"),
		// Company Expense items default to the claim's category and sub type
		expense_type: isCompany.value ? claim.value.expense_category : "",
		expense_sub_type: isCompany.value ? claim.value.expense_sub_type || "" : "",
		payment_mode: "",
		...row,
		description: stripHtml(row.description),
	}
	itemDialog.bills = billsOf(row)
	itemDialog.show = true
}
function saveItem() {
	const r = itemDialog.row
	const missing = []
	if (!r.expense_date) missing.push(__("Expense Date"))
	if (!r.expense_type) missing.push(__("Expense Category"))
	if (itemCategory.value?.sub_types?.length && !r.expense_sub_type)
		missing.push(__(itemCategory.value.sub_type_label || "Sub Type"))
	if (!(r.description || "").trim()) missing.push(__("Description"))
	if (isCompany.value && !(r.payment_to || "").trim()) missing.push(__("Payment To"))
	if (isCompany.value && !r.payment_mode) missing.push(__("Cash or Bank"))
	if (!(+r.amount > 0)) missing.push(__("Amount"))
	const travel = itemNeedsTravel.value
	if (travel && !r.mode_of_travel) missing.push(__("Mode of Travel"))
	if (missing.length) {
		itemDialog.error = __("Please fill: {0}", [missing.join(", ")])
		return
	}
	if (!itemCategory.value?.sub_types?.length) r.expense_sub_type = ""
	const updated = {
		...r,
		mode_of_travel: travel ? r.mode_of_travel : "",
		distance_km: travel ? Math.max(+r.distance_km || 0, 0) : 0,
		bill_attachments: itemDialog.bills.join("\n"),
		bill_attachment: itemDialog.bills[0] || "",
		sanctioned_amount: r.amount,
	}
	if (itemDialog.idx === null) claim.value.expenses.push(updated)
	else claim.value.expenses[itemDialog.idx] = updated
	itemDialog.show = false
}

// ---------- save / actions ----------
function validate() {
	const c = claim.value
	const missing = []
	if (!employee.value) missing.push(__("Employee"))
	if (!c.claim_type) missing.push(__("Claim Type"))
	if (isCompany.value) {
		if (!c.expense_category) missing.push(__("Expense Category"))
		if (category.value?.sub_types?.length && !c.expense_sub_type)
			missing.push(__(category.value.sub_type_label || "Sub Type"))
	}
	;(c.expenses || []).forEach((r, i) => {
		const rc = findCategory(r.expense_type)
		if (!r.expense_type) missing.push(__("Row {0}: {1}", [i + 1, __("Expense Category")]))
		if (rc?.sub_types?.length && !r.expense_sub_type)
			missing.push(__("Row {0}: {1}", [i + 1, __(rc.sub_type_label || "Sub Type")]))
		if (needsTravel(r.expense_type, r.expense_sub_type)) {
			if (!r.mode_of_travel) missing.push(__("Row {0}: {1}", [i + 1, __("Mode of Travel")]))
		}
	})
	if (showStudent.value) {
		STUDENT_FIELDS.filter((f) => f.reqd).forEach((f) => {
			const v = c[f.fieldname]
			if (v === null || v === undefined || v === "") missing.push(f.label)
		})
		if (!(c.reason_for_cancellation || "").trim()) missing.push(__("Reason for Cancellation"))
	}
	if (!(c.claim_description || "").trim()) missing.push(__("Description"))
	if (!c.expenses?.length) missing.push(__("At least one Expense Item"))
	if (missing.length) {
		showError({ message: __("Please fill: {0}", [missing.join(", ")]) })
		return false
	}
	return true
}

async function save(submit) {
	if (!validate()) return
	const c = claim.value
	const data = {
		name: props.id || null,
		employee: employee.value.name,
		attachments: pendingFiles.value.map((f) => f.name),
		expenses: c.expenses,
	}
	;[
		"claim_type",
		"expense_category",
		"expense_sub_type",
		"claim_description",
		"reason_for_cancellation",
		...STUDENT_FIELDS.map((f) => f.fieldname),
	].forEach((f) => (data[f] = c[f] ?? null))
	if (!isCompany.value) {
		// Personal Expense: the server takes these from the first expense item
		data.expense_category = null
		data.expense_sub_type = null
	}
	if (!showStudent.value) {
		// do not keep student details typed in for a category that is no longer selected
		;[...STUDENT_FIELDS.map((f) => f.fieldname), "reason_for_cancellation"].forEach((f) => (data[f] = null))
	}

	saving.value = submit
	try {
		const name = await call(`${API}.save_claim`, { data, submit })
		showSuccess(submit ? __("Submitted for approval") : __("Saved as draft"))
		if (name === props.id) await load()
		else router.replace({ name: "ExpenseClaimDetailView", params: { id: name } })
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
	const rows = reviewing.value
		? claim.value.expenses.map((r) => ({
				name: r.name,
				sanctioned_amount: r.sanctioned_amount,
				approver_remark: r.approver_remark,
		  }))
		: []
	try {
		await call(`${API}.apply_claim_action`, { name: props.id, action, rows })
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
.ecm-card {
	@apply bg-white rounded-xl border border-gray-200 p-4;
}
.ecm-title {
	@apply text-base font-semibold text-green-700 mb-3;
}
.ecm-label {
	@apply block text-xs text-gray-700 mb-1;
}
.ecm-reqd::after {
	content: " *";
	@apply text-red-500;
}
.ecm-input {
	@apply w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-gray-500 focus:ring-0;
}
.ecm-accent {
	@apply border-green-600;
}
.ecm-readonly {
	@apply rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-900 break-words min-h-[36px];
}
</style>
