import type { PointSubmission } from './supabase';

// Points saved before Quick Add cards recorded their own name have only a
// category, so these stand in for them.
const CATEGORY_LABELS: Record<string, string> = {
  sunday_call:   'Sunday Call',
  weekly_photo:  'Photo Contest',
  board_game:    'Game Night',
  recipe:        'Recipe Share',
  miscellaneous: 'Miscellaneous',
};

// What a row of points was for: the name it was saved under, which for a
// Quick Add is the name on the card that day. Photo contest rows carry a
// caption there instead, so they keep the contest's name.
export function pointLabel(item: Pick<PointSubmission, 'category' | 'custom_name'>): string {
  const saved = item.category === 'weekly_photo' ? '' : item.custom_name?.trim();
  return saved || CATEGORY_LABELS[item.category] || 'Points';
}
