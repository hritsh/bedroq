// One-line animations: a function called with 0 to 1000 as it goes. A step may be called after its
// window has gone, so steps check their layers.
#include "app.h"

static void prv_update(Animation *animation, const AnimationProgress progress) {
  AnimStep step = (AnimStep)animation_get_context(animation);
  if (step) step((int)(progress * 1000 / ANIMATION_NORMALIZED_MAX));
}

static const AnimationImplementation s_implementation = { .update = prv_update };

void anim_start(uint32_t ms, uint32_t delay, AnimStep step) {
  Animation *animation = animation_create();
  if (!animation) {
    step(1000);
    return;
  }
  animation_set_implementation(animation, &s_implementation);
  animation_set_handlers(animation, (AnimationHandlers){ 0 }, (void *)step);
  animation_set_curve(animation, AnimationCurveLinear);
  animation_set_duration(animation, ms);
  animation_set_delay(animation, delay);
  animation_schedule(animation);
}

// Runs past the end and settles back, like the watch's own menus. In and out are thousandths.
int ease_back(int t) {
  int u = t - 1000;                   // -1000 to 0
  int sq = u * u / 1000;              // 1000 to 0
  int cube = sq * u / 1000;           // -1000 to 0
  return 1000 + (27 * cube + 17 * sq) / 10;
}

// Fast, then slowing to a stop.
int ease_out(int t) {
  int u = 1000 - t;
  return 1000 - u * u / 1000 * u / 1000;
}
