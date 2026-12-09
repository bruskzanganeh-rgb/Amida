BEGIN;
CREATE OR REPLACE FUNCTION public.receipt_reference_key(value text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE key text; bytes bytea:=''::bytea; pos integer:=1; ch text; segment text; segments text[]:=ARRAY[]::text[];
BEGIN
 IF value IS NULL OR value='' THEN RETURN NULL; END IF;
 IF value ~* '^https?://' THEN
  IF value !~* '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/expenses/' THEN RETURN NULL; END IF;
  key:=regexp_replace(split_part(split_part(value,'?',1),'#',1),'^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/expenses/','','i');
  WHILE pos<=length(key) LOOP
   ch:=substr(key,pos,1);
   IF ch='%' THEN
    IF substr(key,pos+1,2) !~ '^[0-9A-Fa-f]{2}$' THEN RETURN NULL; END IF;
    bytes:=bytes||decode(substr(key,pos+1,2),'hex');pos:=pos+3;
   ELSE bytes:=bytes||convert_to(ch,'UTF8');pos:=pos+1; END IF;
  END LOOP;
  key:=convert_from(bytes,'UTF8');
 ELSE key:=value; END IF;
 FOREACH segment IN ARRAY string_to_array(replace(key,chr(92),'/'),'/') LOOP
  IF segment='' OR segment='.' THEN CONTINUE;
  ELSIF segment='..' THEN segments:=segments[1:greatest(coalesce(array_length(segments,1),0)-1,0)];
  ELSE segments:=array_append(segments,segment); END IF;
 END LOOP;
 RETURN array_to_string(segments,'/');
EXCEPTION WHEN character_not_in_repertoire OR untranslatable_character THEN RETURN NULL;
END $$;
COMMIT;
