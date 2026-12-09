BEGIN;
-- Completion is recorded only after every required write has succeeded.
CREATE TABLE public.registration_completions (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  completed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.registration_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_completions FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.complete_registration(
  p_user_id uuid, p_company_name text DEFAULT '',
  p_invitation_code text DEFAULT NULL, p_invitation_token text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  user_email text;
  invitation public.company_invitations%ROWTYPE;
  registration_code public.invitation_codes%ROWTYPE;
BEGIN
  -- This function is called only after the API verifies ownership.
  SELECT email INTO user_email FROM auth.users WHERE id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','User not found','status',404); END IF;
  IF EXISTS (SELECT 1 FROM public.registration_completions WHERE user_id=p_user_id) THEN
    RETURN jsonb_build_object('ok',true,'status',200);
  END IF;
  IF nullif(p_invitation_token,'') IS NOT NULL THEN
    SELECT * INTO invitation FROM public.company_invitations WHERE token=p_invitation_token FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','Invalid invitation','status',400); END IF;
    IF invitation.used_by IS NOT NULL AND invitation.used_by<>p_user_id THEN
      RETURN jsonb_build_object('error','Invitation already used','status',410);
    END IF;
    IF invitation.used_by IS NULL AND invitation.expires_at<=now() THEN
      RETURN jsonb_build_object('error','Invitation expired','status',410);
    END IF;
    IF invitation.invited_email IS NULL OR lower(trim(invitation.invited_email))<>lower(trim(user_email)) THEN
      RETURN jsonb_build_object('error','Invitation is for a different email','status',403);
    END IF;
    IF EXISTS (SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL AND company_id<>invitation.company_id) THEN
      RETURN jsonb_build_object('error','Already a member of another company','status',409);
    END IF;
  ELSE
    SELECT * INTO registration_code FROM public.invitation_codes
      WHERE code=upper(trim(p_invitation_code)) FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('error','Invalid registration code','status',400); END IF;
    -- An older partial setup may already have consumed this user's code.
    IF registration_code.used_by IS DISTINCT FROM p_user_id AND
      (registration_code.use_count>=registration_code.max_uses OR registration_code.expires_at<=now()) THEN
      RETURN jsonb_build_object('error','Registration code unavailable','status',400);
    END IF;
  END IF;

  INSERT INTO public.company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
    VALUES(p_user_id,coalesce(p_company_name,''),'','','','','','SEK',false)
    ON CONFLICT(user_id) DO NOTHING;
  IF invitation.id IS NOT NULL THEN
    INSERT INTO public.company_members(company_id,user_id,role)
      VALUES(invitation.company_id,p_user_id,'member')
      ON CONFLICT(company_id,user_id) DO UPDATE SET removed_at=NULL;
    UPDATE public.company_invitations SET used_by=p_user_id,used_at=coalesce(used_at,now()) WHERE id=invitation.id;
    INSERT INTO public.subscriptions(user_id,company_id,plan,status)
      VALUES(p_user_id,invitation.company_id,'team','active') ON CONFLICT(user_id) DO NOTHING;
    UPDATE public.company_settings SET onboarding_completed=true WHERE user_id=p_user_id;
  ELSE
    INSERT INTO public.subscriptions(user_id,plan,status) VALUES(p_user_id,'free','active') ON CONFLICT(user_id) DO NOTHING;
    IF registration_code.used_by IS DISTINCT FROM p_user_id THEN
      UPDATE public.invitation_codes SET use_count=use_count+1,used_by=p_user_id,used_at=now() WHERE id=registration_code.id;
    END IF;
  END IF;
  INSERT INTO public.registration_completions(user_id) VALUES(p_user_id);
  RETURN jsonb_build_object('ok',true,'status',200,'created',true);
END;
$$;
REVOKE ALL ON FUNCTION public.complete_registration(uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_registration(uuid,text,text,text) TO service_role;
COMMIT;
