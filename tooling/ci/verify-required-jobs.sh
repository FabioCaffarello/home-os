#!/bin/sh

set -eu

failed=0
for job_result in \
	"quality:${QUALITY_RESULT:-missing}" \
	"worker_e2e:${WORKER_E2E_RESULT:-missing}" \
	"postgres_integration:${POSTGRES_INTEGRATION_RESULT:-missing}"; do
	job=${job_result%%:*}
	result=${job_result#*:}
	if [ "$result" != success ]; then
		printf 'Required CI job %s did not succeed (result: %s).\n' "$job" "$result" >&2
		failed=1
	fi
done

if [ "$failed" -ne 0 ]; then
	exit 1
fi

printf '%s\n' 'All mandatory CI jobs succeeded.'
