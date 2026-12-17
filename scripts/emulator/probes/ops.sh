#!/usr/bin/env bash
# Probes: CloudWatch Logs, metric alarm, SNS, Budgets. Contract: see the header of scripts/emulator/probe.sh.
# Definitions only; every probe uses its own `probe-` resources and removes them afterwards.

# item: CloudWatch Logs put + read back
probe_logs() {
  g="probe-log-group"
  local s="probe-stream" msg out now got
  cleanup_logs() { pa logs delete-log-group --log-group-name "$g" > /dev/null 2>&1 || true; }
  trap cleanup_logs EXIT
  cleanup_logs
  msg="probe-message-$$-${RANDOM:-0}"
  if ! out="$(pa logs create-log-group --log-group-name "$g" 2>&1)"; then
    probe_report "not supported" "create-log-group failed: $(p_errcode "$out")"
    return
  fi
  pa logs create-log-stream --log-group-name "$g" --log-stream-name "$s" > /dev/null 2>&1 || true
  now="$(($(date +%s) * 1000))"
  if ! out="$(pa logs put-log-events --log-group-name "$g" --log-stream-name "$s" \
    --log-events "timestamp=${now},message=${msg}" 2>&1)"; then
    probe_report partial "log group created, put-log-events failed: $(p_errcode "$out")"
    return
  fi
  got="$(pa logs get-log-events --log-group-name "$g" --log-stream-name "$s" --query 'events[].message' --output text 2> /dev/null | tr -d '\r' || true)"
  case "$got" in
    *"$msg"*) probe_report works "put-log-events, get-log-events returned the same message" ;;
    *) probe_report partial "put-log-events accepted, but get-log-events did not return it" ;;
  esac
}

# item: CloudWatch metric alarm reaches ALARM
probe_alarm() {
  a="probe-alarm"
  local ns="probe-namespace" m="probe-metric-$$-${RANDOM:-0}" out state="" n=0 max=24 period=60
  cleanup_alarm() { pa cloudwatch delete-alarms --alarm-names "$a" > /dev/null 2>&1 || true; }
  trap cleanup_alarm EXIT
  cleanup_alarm
  if ! out="$(pa cloudwatch put-metric-alarm --alarm-name "$a" --namespace "$ns" --metric-name "$m" \
    --statistic Maximum --period "$period" --evaluation-periods 1 --threshold 1 \
    --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching 2>&1)"; then
    probe_report "not supported" "put-metric-alarm failed: $(p_errcode "$out")"
    return
  fi
  # A fresh metric name per run: data of an earlier run must not trigger the alarm. Only real metric data counts as evidence; set-alarm-state is not used. Wait at most ~max*5 seconds.
  while [ "$n" -lt "$max" ]; do
    pa cloudwatch put-metric-data --namespace "$ns" --metric-data "MetricName=${m},Value=5,Unit=Count" > /dev/null 2>&1 || true
    state="$(pa cloudwatch describe-alarms --alarm-names "$a" --query 'MetricAlarms[0].StateValue' --output text 2> /dev/null | tr -d '\r' || true)"
    [ "$state" != "ALARM" ] || break
    sleep 5
    n=$((n + 1))
  done
  if [ "$state" = "ALARM" ]; then
    probe_report works "state became ALARM after ~$((n * 5))s from real metric data (value 5 > threshold 1)"
  else
    probe_report partial "alarm created, metric data accepted, but state stayed '${state:-unknown}' for ~$((max * 5))s"
  fi
}

# item: SNS publish reaches an SQS subscriber
probe_sns() {
  tarn=""
  qurl=""
  local topic="probe-topic" queue="probe-queue" qarn msg out got early pol
  cleanup_sns() {
    [ -z "${tarn:-}" ] || pa sns delete-topic --topic-arn "$tarn" > /dev/null 2>&1 || true
    [ -z "${qurl:-}" ] || pa sqs delete-queue --queue-url "$qurl" > /dev/null 2>&1 || true
  }
  trap cleanup_sns EXIT
  tarn="arn:aws:sns:${AWS_REGION}:$(p_account):${topic}"
  qurl="$(pa sqs get-queue-url --queue-name "$queue" --query QueueUrl --output text 2> /dev/null | tr -d '\r' || true)"
  cleanup_sns
  tarn=""
  qurl=""
  if ! tarn="$(pa sns create-topic --name "$topic" --query TopicArn --output text 2>&1 | tr -d '\r')" || [ -z "$tarn" ]; then
    probe_report "not supported" "create-topic failed: $(p_errcode "$tarn")"
    tarn=""
    return
  fi
  qurl="$(pa sqs create-queue --queue-name "$queue" --query QueueUrl --output text 2> /dev/null | tr -d '\r' || true)"
  qarn="$(pa sqs get-queue-attributes --queue-url "$qurl" --attribute-names QueueArn --query Attributes.QueueArn --output text 2> /dev/null | tr -d '\r' || true)"
  if [ -z "$qurl" ] || [ -z "$qarn" ]; then
    probe_report partial "topic created; the SQS queue (receiver for the check) could not be created"
    return
  fi
  if ! out="$(pa sns subscribe --topic-arn "$tarn" --protocol sqs --notification-endpoint "$qarn" 2>&1)"; then
    probe_report partial "topic created, subscribe to SQS failed: $(p_errcode "$out")"
    return
  fi
  msg="probe-sns-$$-${RANDOM:-0}"
  # 1st publish without a queue policy: AWS does not deliver then; we only note what the emulator does.
  pa sns publish --topic-arn "$tarn" --message "${msg}-nopolicy" > /dev/null 2>&1 || true
  early="$(pa sqs receive-message --queue-url "$qurl" --wait-time-seconds 2 --query 'Messages[0].Body' --output text 2> /dev/null | tr -d '\r' || true)"
  case "$early" in *"${msg}-nopolicy"*) early="delivered" ;; *) early="not delivered" ;; esac
  pol="{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"sns.amazonaws.com\"},\"Action\":\"sqs:SendMessage\",\"Resource\":\"${qarn}\",\"Condition\":{\"ArnEquals\":{\"aws:SourceArn\":\"${tarn}\"}}}]}"
  pol="$(printf '%s' "$pol" | sed 's/"/\\"/g')"
  if ! out="$(pa sqs set-queue-attributes --queue-url "$qurl" --attributes "{\"Policy\":\"${pol}\"}" 2>&1)"; then
    probe_report partial "subscribed; setting the queue policy failed: $(p_errcode "$out")"
    return
  fi
  if ! out="$(pa sns publish --topic-arn "$tarn" --message "$msg" 2>&1)"; then
    probe_report partial "subscribed, publish failed: $(p_errcode "$out")"
    return
  fi
  got="$(pa sqs receive-message --queue-url "$qurl" --wait-time-seconds 5 --max-number-of-messages 1 --query 'Messages[0].Body' --output text 2> /dev/null | tr -d '\r' || true)"
  case "$got" in
    *"$msg"*) probe_report works "arrived in the SQS queue after a queue policy was set; without policy: ${early}" ;;
    *) probe_report partial "publish accepted, nothing arrived in SQS within 5s (without policy: ${early})" ;;
  esac
}

# item: Budgets create + describe (alerts cannot be observed)
probe_budgets() {
  name="probe-budget"
  local out got
  acct="$(p_account)"
  cleanup_budget() { pa budgets delete-budget --account-id "$acct" --budget-name "$name" > /dev/null 2>&1 || true; }
  trap cleanup_budget EXIT
  cleanup_budget
  if ! out="$(pa budgets create-budget --account-id "$acct" \
    --budget "{\"BudgetName\":\"${name}\",\"BudgetLimit\":{\"Amount\":\"10\",\"Unit\":\"USD\"},\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\"}" \
    --notifications-with-subscribers '[{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80,"ThresholdType":"PERCENTAGE"},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"probe@example.invalid"}]}]' 2>&1)"; then
    probe_report "not supported" "create-budget failed: $(p_errcode "$out")"
    return
  fi
  got="$(pa budgets describe-budgets --account-id "$acct" --query "Budgets[?BudgetName=='${name}'].BudgetName" --output text 2> /dev/null | tr -d '\r' || true)"
  case "$got" in
    *"$name"*) probe_report partial "create-budget + describe-budgets returned it; whether the 80% alert fires cannot be observed" ;;
    *) probe_report partial "create-budget accepted, but describe-budgets did not list it" ;;
  esac
}
