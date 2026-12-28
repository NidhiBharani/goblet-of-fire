<script setup lang="ts">
import { computed } from 'vue';
import { useCalibrationReplies } from './judges';

/** A criterion of a calibration reply in its own words. */
const props = defineProps<{ number: number; criterion: string }>();
const { data } = useCalibrationReplies();
const text = computed(
  () =>
    data.value
      ?.find((r) => r.number === props.number)
      ?.criteria.find((c) => c.id === props.criterion)?.text,
);
</script>

<template>{{ text ?? 'criterion ' + criterion }}</template>
