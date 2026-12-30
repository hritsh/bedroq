// Branding for the watch side: the name and colours. The sprite and menu icon are the
// images in resources/images (sprite_*.png, menu_icon*.png); the phone side's branding is
// in src/pkjs/brand.js and package.json. A rebrand only touches those.
#pragma once

#define BRAND_NAME "Bedroq"

// Home, reply and ringing screens: white on deep red. Black on red is hard to read.
#define THEME_BG PBL_IF_COLOR_ELSE(GColorDarkCandyAppleRed, GColorWhite)
#define THEME_FG PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack)
#define THEME_ACCENT PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack)
// Lists are dark too, with red on the selected row.
#define LIST_BG GColorBlack
#define LIST_FG GColorWhite
#define LIST_HIGHLIGHT PBL_IF_COLOR_ELSE(GColorRed, GColorWhite)
#define LIST_HIGHLIGHT_FG PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack)
