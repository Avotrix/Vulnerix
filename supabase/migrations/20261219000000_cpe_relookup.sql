-- cpe_worker.py now ignores build flavours after the version in program names ("ImageMagick 7.1.2-10 Q16-HDRI"),
-- which turns some "needs review" / "not found" lookups into confident matches. Let the next agent scan
-- queue those names again instead of waiting out the 30-day retry. Manual mappings are not touched.
UPDATE public.cpe_resolution
   SET retry_after = now()
 WHERE source = 'nvd_api'
   AND status IN ('needs_review', 'unmatched');
