BEGIN;
CREATE OR REPLACE FUNCTION public.accept_company_invitation(invitation_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid uuid := auth.uid();
  user_email text;
  invitation public.company_invitations%ROWTYPE;
  company_name text;
BEGIN
  IF uid IS NULL THEN RETURN jsonb_build_object('error','Unauthorized','status',401); END IF;
  -- Serialize joins by the same user, including different invitation tokens.
  SELECT email INTO user_email FROM auth.users WHERE id = uid FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Unauthorized','status',401); END IF;
  IF EXISTS (SELECT 1 FROM public.company_members WHERE user_id = uid AND removed_at IS NULL) THEN
    RETURN jsonb_build_object('error','Already a member of a company','status',400);
  END IF;
  SELECT * INTO invitation FROM public.company_invitations WHERE token = invitation_token FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('error','Invalid invitation','status',404); END IF;
  IF invitation.expires_at <= now() THEN RETURN jsonb_build_object('error','Invitation expired','status',410); END IF;
  IF invitation.used_by IS NOT NULL THEN RETURN jsonb_build_object('error','Invitation already used','status',410); END IF;
  IF invitation.invited_email IS NOT NULL AND lower(trim(invitation.invited_email)) <> lower(trim(user_email)) THEN
    RETURN jsonb_build_object('error','Invitation is for a different email','status',403);
  END IF;
  INSERT INTO public.company_members(company_id,user_id,role)
    VALUES (invitation.company_id,uid,'member')
    ON CONFLICT (company_id,user_id) DO UPDATE SET removed_at = NULL, role = 'member';
  UPDATE public.company_invitations SET used_by = uid, used_at = now() WHERE id = invitation.id;
  SELECT c.company_name INTO company_name FROM public.companies c WHERE c.id = invitation.company_id;
  RETURN jsonb_build_object('success',true,'company_id',invitation.company_id,'company_name',company_name,'status',200);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_company_invitation(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accept_company_invitation(text) TO authenticated;
COMMIT;
