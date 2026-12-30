// The sprite's frames, and a layer that shows one. Windows change the frame, not the bitmap, so on
// watches with little memory only the frame on screen needs to be loaded.
#include "app.h"

static GBitmap *s_frames[SpriteFrameCount];
#if defined(SMALL_RAM)
#define FRAMES_KEPT 1
#else
#define FRAMES_KEPT SpriteFrameCount
#endif

// The big screens (Time 2, Round 2) get the sprite at 4x, the others at 3x.
#if PBL_DISPLAY_WIDTH >= 200
#define ID(name) RESOURCE_ID_SPRITE_##name##_BIG
#else
#define ID(name) RESOURCE_ID_SPRITE_##name
#endif
static const uint32_t s_ids[SpriteFrameCount] = {
  ID(IDLE), ID(BLINK), ID(TALK), ID(WAVE), ID(LISTEN), ID(THINK_A), ID(THINK_B), ID(CHEER), ID(SAD),
};

static GBitmap *prv_frame(SpriteFrame frame) {
  if (frame >= SpriteFrameCount) frame = SpriteIdle;
  if (s_frames[frame]) return s_frames[frame];
  if (FRAMES_KEPT < SpriteFrameCount) sprite_release();
  s_frames[frame] = gbitmap_create_with_resource(s_ids[frame]);
  return s_frames[frame];
}

void sprite_release(void) {
  for (int i = 0; i < SpriteFrameCount; i++) {
    if (s_frames[i]) gbitmap_destroy(s_frames[i]);
    s_frames[i] = NULL;
  }
}

static void prv_update(Layer *layer, GContext *ctx) {
  GBitmap *bitmap = prv_frame(*(SpriteFrame *)layer_get_data(layer));
  if (!bitmap) return;
  graphics_context_set_compositing_mode(ctx, GCompOpSet);
  graphics_draw_bitmap_in_rect(ctx, bitmap, gbitmap_get_bounds(bitmap));
}

Layer *sprite_layer_create(GPoint at, SpriteFrame frame) {
  Layer *layer = layer_create_with_data(GRect(at.x, at.y, SPRITE_W, SPRITE_H), sizeof(SpriteFrame));
  *(SpriteFrame *)layer_get_data(layer) = frame;
  layer_set_update_proc(layer, prv_update);
  return layer;
}

void sprite_layer_set(Layer *layer, SpriteFrame frame) {
  if (!layer) return;
  SpriteFrame *shown = layer_get_data(layer);
  if (*shown == frame) return;
  *shown = frame;
  layer_mark_dirty(layer);
}
