/** Integration tests may mutate fixtures. Never inherit a developer/production .env. */
function required(name:string) {
 const value=process.env[name]
 if(!value) throw new Error(`Missing isolated integration setting: ${name}. Use the local integration runner.`)
 return value
}
if(process.env.AMIDA_LOCAL_INTEGRATION!=='1') throw new Error('Integration tests require the isolated local runner.')
export const BASE_URL=required('AMIDA_TEST_BASE_URL')
if(BASE_URL!=='http://127.0.0.1:3102' || required('NEXT_PUBLIC_SUPABASE_URL')!=='http://127.0.0.1:58321') throw new Error('Integration tests are restricted to the isolated local services.')
required('NEXT_PUBLIC_SUPABASE_ANON_KEY');required('SUPABASE_SERVICE_ROLE_KEY');required('E2E_EMAIL');required('E2E_PASSWORD')
function id(name:string){const value=required(name);if(!/^[a-f0-9-]{36}$/i.test(value))throw new Error('Invalid integration fixture identity');return value}
export const TEST_COMPANY_ID=id('AMIDA_TEST_COMPANY_ID')
export const TEST_OWNER_ID=id('AMIDA_TEST_OWNER_ID')
export const OTHER_COMPANY_ID=id('AMIDA_TEST_OTHER_COMPANY_ID')
export const OTHER_USER_ID=id('AMIDA_TEST_OTHER_USER_ID')
