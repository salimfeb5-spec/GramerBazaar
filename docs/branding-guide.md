# GramerBazaar Branding Guide

## Brand assets

- **Official logo:** Put the approved logo in `public/assets/logo/`. The header currently uses `public/assets/logo/logo.png`.
- **Wordmark:** The continuous `GramerBazaar` SVG is `public/assets/branding/gramerbazaar-wordmark.svg`. It uses navy and complementary blue text with an electric-blue/cyan USA gradient and a restrained USA-only glow. Its text colors adapt to the viewer's light/dark preference. The header renders it beside the official logo; adjust `.brand-wordmark` sizing in `src/app/globals.css` for desktop and mobile layouts.
- **Banners:** Put campaign and category banner images in `public/assets/banners/` and reference them from the relevant page or component as `/assets/banners/<file-name>`.
- **Homepage hero image:** Put the selected hero image at `public/assets/banners/homepage-hero.jpg`. The current hero uses a remote Unsplash image in `src/app/globals.css` (`.hero` background); to switch to the local image, change that background URL to `/assets/banners/homepage-hero.jpg`. Keep the background-size behavior so the image remains responsive.

## Colors and slogan

The shared marketplace palette is defined as CSS custom properties at the top of `src/app/globals.css`:

- Primary blue: `#00AEEF`
- Secondary blue: `#0077CC`
- Accent blue: `#38BDF8`

Tailwind color utilities are configured in `tailwind.config.ts`; keep its `brand` shades aligned with the CSS tokens if the palette changes. The header tagline and homepage hero use the slogan **“A little more local, a lot more lovely.”**

## Changing branding later

1. Replace or add official logo files under `public/assets/logo/`, then update the image source in `src/components/Header.tsx` if its filename changes.
2. Edit `public/assets/branding/gramerbazaar-wordmark.svg` to adjust the wordmark. Its blue gradient, restrained glow, and light/dark text colors are defined in the SVG.
3. Add hero or campaign artwork under `public/assets/banners/`, then update the `.hero` background in `src/app/globals.css`.
4. Update the primary/secondary/accent CSS variables in `src/app/globals.css` and align `tailwind.config.ts`.
5. Keep the slogan consistent in the header, homepage hero, and README when changing brand copy.
