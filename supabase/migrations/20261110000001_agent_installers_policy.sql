-- Allow signed-in portal users to create signed download URLs for the shared agent MSI.
DROP POLICY IF EXISTS agent_installers_select_auth ON storage.objects;
CREATE POLICY agent_installers_select_auth ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'agent-installers');