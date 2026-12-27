<template>
  <section class="card stack">
    <p class="line">Evaluate agents across harness, model and settings</p>
    <div>
      <div
        class="interval"
        role="img"
        aria-label="Example result: 62 points worse than baseline, interval 38 to 82"
      >
        <i class="tick" style="left: 0" />
        <i class="tick" style="left: 25%" />
        <i class="tick" style="left: 75%" />
        <i class="tick" style="right: 0" />
        <i class="zero" />
        <i class="bar" style="left: 9%; width: 22%" />
        <i class="point" style="left: 19%" />
      </div>
      <div class="scale" aria-hidden="true">
        <span>−100</span><span>−50</span><span>0</span><span>+50</span><span>+100</span>
      </div>
      <div class="scale">
        <span>Worse than baseline</span><span>Example</span><span>Better than baseline</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.line {
  font-weight: 600;
}

.interval {
  position: relative;
  height: 22px;
  margin-top: 4px;
}

.interval::before {
  position: absolute;
  top: 10px;
  right: 0;
  left: 0;
  height: 2px;
  background: var(--track);
  content: '';
}

.interval i {
  position: absolute;
}

.tick {
  top: 5px;
  bottom: 5px;
  width: 1px;
  background: var(--border-strong);
}

.zero {
  top: 1px;
  bottom: 1px;
  left: 50%;
  width: 1px;
  background: var(--rule);
}

.bar {
  top: 7px;
  height: 8px;
  border-radius: 4px;
  background: var(--bad-solid);
}

.point {
  top: 4px;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  border: 3px solid var(--bad-solid);
  border-radius: 50%;
  background: var(--surface);
}

.scale {
  display: flex;
  justify-content: space-between;
  color: var(--muted);
}
</style>
