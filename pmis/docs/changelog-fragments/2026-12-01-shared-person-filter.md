# Shared person filter on the holder workload (item 30.5)

- One shared PersonFilter component (components/PersonFilter.tsx): a select of the people in the
  rows on screen, "All people" by default, kept in the URL as ?person=.
- Applied to the holder workload (Workload > open and late tasks per holder) alongside the region
  filter. The same component drops into the capacity and crews views when those surfaces land.
