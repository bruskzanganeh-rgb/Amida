export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '13.0.5'
  }
  public: {
    Tables: {
      business_owner_offers: {
        Row: {
          restart_attempt: string
          restart_price: string | null
          id: string
          company_id: string
          owner_id: string
          successor_id: string
          source_subscription: string
          price_id: string
          renewal_at: string
          accepted_at: string | null
          payment_confirmed_at: string | null
          prepared_subscription: string | null
          setup_intent_id: string | null
          payment_customer_id: string | null
          payment_method_id: string | null
        }
        Insert: {
          company_id: string
          owner_id: string
          successor_id: string
          source_subscription: string
          price_id: string
          renewal_at: string
          id?: string
          accepted_at?: string | null
          payment_confirmed_at?: string | null
          prepared_subscription?: string | null
          setup_intent_id?: string | null
          payment_customer_id?: string | null
          payment_method_id?: string | null
        }
        Update: {
          restart_attempt?: string
          restart_price?: string | null
          accepted_at?: string | null
          payment_confirmed_at?: string | null
          prepared_subscription?: string | null
          setup_intent_id?: string | null
          payment_customer_id?: string | null
          payment_method_id?: string | null
        }
        Relationships: []
      }
      activity_events: {
        Row: {
          created_at: string | null
          entity_id: string | null
          entity_type: string | null
          event_type: string
          id: string
          ip_address: unknown
          metadata: Json | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_type: string
          id?: string
          ip_address?: unknown
          metadata?: Json | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          entity_id?: string | null
          entity_type?: string | null
          event_type?: string
          id?: string
          ip_address?: unknown
          metadata?: Json | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
      admin_users: {
        Row: {
          granted_at: string | null
          granted_by: string | null
          id: string
          user_id: string
        }
        Insert: {
          granted_at?: string | null
          granted_by?: string | null
          id?: string
          user_id: string
        }
        Update: {
          granted_at?: string | null
          granted_by?: string | null
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_usage_logs: {
        Row: {
          created_at: string | null
          estimated_cost_usd: number
          id: string
          input_tokens: number
          metadata: Json | null
          model: string
          output_tokens: number
          usage_type: string
          user_id: string | null
        }
        Insert: {
          created_at?: string | null
          estimated_cost_usd: number
          id?: string
          input_tokens: number
          metadata?: Json | null
          model: string
          output_tokens: number
          usage_type: string
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          estimated_cost_usd?: number
          id?: string
          input_tokens?: number
          metadata?: Json | null
          model?: string
          output_tokens?: number
          usage_type?: string
          user_id?: string | null
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          scopes: string[]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          scopes?: string[]
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          scopes?: string[]
          user_id?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          changed_fields: string[] | null
          created_at: string | null
          id: number
          new_data: Json | null
          old_data: Json | null
          record_id: string
          table_name: string
          user_id: string | null
        }
        Insert: {
          action: string
          changed_fields?: string[] | null
          created_at?: string | null
          id?: number
          new_data?: Json | null
          old_data?: Json | null
          record_id: string
          table_name: string
          user_id?: string | null
        }
        Update: {
          action?: string
          changed_fields?: string[] | null
          created_at?: string | null
          id?: number
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string
          table_name?: string
          user_id?: string | null
        }
        Relationships: []
      }
      client_errors: {
        Row: {
          component_stack: string | null
          created_at: string | null
          error_message: string
          error_stack: string | null
          id: string
          url: string | null
          user_agent: string | null
          user_id: string | null
        }
        Insert: {
          component_stack?: string | null
          created_at?: string | null
          error_message: string
          error_stack?: string | null
          id?: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          component_stack?: string | null
          created_at?: string | null
          error_message?: string
          error_stack?: string | null
          id?: string
          url?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      clients: {
        Row: {
          archived_at: string | null
          address: string | null
          client_code: string | null
          company_id: string | null
          country_code: string | null
          created_at: string | null
          email: string | null
          id: string
          invoice_language: string | null
          name: string
          notes: string | null
          org_number: string | null
          payment_terms: number | null
          reference_person: string | null
          updated_at: string | null
          user_id: string | null
          vat_number: string | null
        }
        Insert: {
          archived_at?: string | null
          address?: string | null
          client_code?: string | null
          company_id?: string | null
          country_code?: string | null
          created_at?: string | null
          email?: string | null
          id?: string
          invoice_language?: string | null
          name: string
          notes?: string | null
          org_number?: string | null
          payment_terms?: number | null
          reference_person?: string | null
          updated_at?: string | null
          user_id?: string | null
          vat_number?: string | null
        }
        Update: {
          archived_at?: string | null
          address?: string | null
          client_code?: string | null
          company_id?: string | null
          country_code?: string | null
          created_at?: string | null
          email?: string | null
          id?: string
          invoice_language?: string | null
          name?: string
          notes?: string | null
          org_number?: string | null
          payment_terms?: number | null
          reference_person?: string | null
          updated_at?: string | null
          user_id?: string | null
          vat_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'clients_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      companies: {
        Row: {
          address: string
          bank_account: string
          bank_address: string | null
          bankgiro: string | null
          base_currency: string | null
          bic: string | null
          city: string | null
          company_name: string
          country_code: string | null
          created_at: string | null
          email: string
          email_inbound_address: string | null
          gig_visibility: string
          iban: string | null
          id: string
          invoice_prefix: string | null
          invoice_bcc_email: string | null
          late_payment_interest_text: string | null
          logo_url: string | null
          next_invoice_number: number | null
          org_number: string
          our_reference: string | null
          payment_terms_default: number | null
          phone: string
          postal_code: string | null
          show_logo_on_invoice: boolean | null
          updated_at: string | null
          vat_registration_number: string | null
        }
        Insert: {
          address?: string
          bank_account?: string
          bank_address?: string | null
          bankgiro?: string | null
          base_currency?: string | null
          bic?: string | null
          city?: string | null
          company_name?: string
          country_code?: string | null
          created_at?: string | null
          email?: string
          email_inbound_address?: string | null
          gig_visibility?: string
          iban?: string | null
          id?: string
          invoice_prefix?: string | null
          invoice_bcc_email?: string | null
          late_payment_interest_text?: string | null
          logo_url?: string | null
          next_invoice_number?: number | null
          org_number?: string
          our_reference?: string | null
          payment_terms_default?: number | null
          phone?: string
          postal_code?: string | null
          show_logo_on_invoice?: boolean | null
          updated_at?: string | null
          vat_registration_number?: string | null
        }
        Update: {
          address?: string
          bank_account?: string
          bank_address?: string | null
          bankgiro?: string | null
          base_currency?: string | null
          bic?: string | null
          city?: string | null
          company_name?: string
          country_code?: string | null
          created_at?: string | null
          email?: string
          email_inbound_address?: string | null
          gig_visibility?: string
          iban?: string | null
          id?: string
          invoice_prefix?: string | null
          invoice_bcc_email?: string | null
          late_payment_interest_text?: string | null
          logo_url?: string | null
          next_invoice_number?: number | null
          org_number?: string
          our_reference?: string | null
          payment_terms_default?: number | null
          phone?: string
          postal_code?: string | null
          show_logo_on_invoice?: boolean | null
          updated_at?: string | null
          vat_registration_number?: string | null
        }
        Relationships: []
      }
      company_documents: {
        Row: {
          import_fingerprint: string | null
          category: string
          company_id: string
          description: string | null
          document_date: string | null
          file_name: string
          file_path: string
          file_size: number | null
          file_type: string | null
          id: string
          uploaded_at: string | null
          user_id: string | null
        }
        Insert: {
          import_fingerprint?: string | null
          category?: string
          company_id?: string
          description?: string | null
          document_date?: string | null
          file_name: string
          file_path: string
          file_size?: number | null
          file_type?: string | null
          id?: string
          uploaded_at?: string | null
          user_id?: string | null
        }
        Update: {
          import_fingerprint?: string | null
          category?: string
          company_id?: string
          description?: string | null
          document_date?: string | null
          file_name?: string
          file_path?: string
          file_size?: number | null
          file_type?: string | null
          id?: string
          uploaded_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'company_documents_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      company_invitations: {
        Row: {
          company_id: string
          created_at: string | null
          expires_at: string | null
          id: string
          invited_by: string
          invited_email: string | null
          token: string
          used_at: string | null
          used_by: string | null
        }
        Insert: {
          company_id: string
          created_at?: string | null
          expires_at?: string | null
          id?: string
          invited_by: string
          invited_email?: string | null
          token?: string
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string | null
          expires_at?: string | null
          id?: string
          invited_by?: string
          invited_email?: string | null
          token?: string
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'company_invitations_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      company_members: {
        Row: {
          company_id: string
          full_name: string | null
          id: string
          joined_at: string | null
          removed_at: string | null
          role: string
          user_id: string
        }
        Insert: {
          company_id: string
          full_name?: string | null
          id?: string
          joined_at?: string | null
          removed_at?: string | null
          role?: string
          user_id: string
        }
        Update: {
          company_id?: string
          full_name?: string | null
          id?: string
          joined_at?: string | null
          removed_at?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'company_members_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      company_settings: {
        Row: {
          address: string
          bank_account: string
          base_currency: string | null
          calendar_show_all_members: boolean | null
          calendar_token: string | null
          company_name: string
          country_code: string | null
          created_at: string | null
          email: string
          email_inbound_address: string | null
          id: string
          instruments_text: string | null
          invoice_prefix: string | null
          late_payment_interest_text: string | null
          locale: string | null
          logo_url: string | null
          next_invoice_number: number | null
          onboarding_completed: boolean | null
          org_number: string
          our_reference: string | null
          payment_terms_default: number | null
          phone: string
          show_logo_on_invoice: boolean | null
          show_only_my_data: boolean | null
          timezone: string | null
          updated_at: string | null
          user_id: string | null
          vat_registration_number: string | null
        }
        Insert: {
          address: string
          bank_account: string
          base_currency?: string | null
          calendar_show_all_members?: boolean | null
          calendar_token?: string | null
          company_name: string
          country_code?: string | null
          created_at?: string | null
          email: string
          email_inbound_address?: string | null
          id?: string
          instruments_text?: string | null
          invoice_prefix?: string | null
          late_payment_interest_text?: string | null
          locale?: string | null
          logo_url?: string | null
          next_invoice_number?: number | null
          onboarding_completed?: boolean | null
          org_number: string
          our_reference?: string | null
          payment_terms_default?: number | null
          phone: string
          show_logo_on_invoice?: boolean | null
          show_only_my_data?: boolean | null
          timezone?: string | null
          updated_at?: string | null
          user_id?: string | null
          vat_registration_number?: string | null
        }
        Update: {
          address?: string
          bank_account?: string
          base_currency?: string | null
          calendar_show_all_members?: boolean | null
          calendar_token?: string | null
          company_name?: string
          country_code?: string | null
          created_at?: string | null
          email?: string
          email_inbound_address?: string | null
          id?: string
          instruments_text?: string | null
          invoice_prefix?: string | null
          late_payment_interest_text?: string | null
          locale?: string | null
          logo_url?: string | null
          next_invoice_number?: number | null
          onboarding_completed?: boolean | null
          org_number?: string
          our_reference?: string | null
          payment_terms_default?: number | null
          phone?: string
          show_logo_on_invoice?: boolean | null
          show_only_my_data?: boolean | null
          timezone?: string | null
          updated_at?: string | null
          user_id?: string | null
          vat_registration_number?: string | null
        }
        Relationships: []
      }
      contacts: {
        Row: {
          client_id: string
          company_id: string | null
          created_at: string | null
          email: string | null
          id: string
          name: string
          phone: string | null
          role: string | null
          user_id: string | null
        }
        Insert: {
          client_id: string
          company_id?: string | null
          created_at?: string | null
          email?: string | null
          id?: string
          name: string
          phone?: string | null
          role?: string | null
          user_id?: string | null
        }
        Update: {
          client_id?: string
          company_id?: string | null
          created_at?: string | null
          email?: string | null
          id?: string
          name?: string
          phone?: string | null
          role?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'contacts_client_id_fkey'
            columns: ['client_id']
            isOneToOne: false
            referencedRelation: 'clients'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'contacts_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      exchange_rates: {
        Row: {
          base_currency: string
          created_at: string | null
          date: string
          id: string
          rate: number
          source: string | null
          target_currency: string
          user_id: string | null
        }
        Insert: {
          base_currency: string
          created_at?: string | null
          date: string
          id?: string
          rate: number
          source?: string | null
          target_currency: string
          user_id?: string | null
        }
        Update: {
          base_currency?: string
          created_at?: string | null
          date?: string
          id?: string
          rate?: number
          source?: string | null
          target_currency?: string
          user_id?: string | null
        }
        Relationships: []
      }
      expenses: {
        Row: {
          import_fingerprint: string | null
          amount: number
          amount_base: number | null
          attachment_url: string | null
          category: string | null
          company_id: string | null
          created_at: string | null
          currency: string | null
          date: string
          file_size: number | null
          file_url: string | null
          gig_id: string | null
          id: string
          reimbursement_payer_name: string | null
          is_private: boolean
          notes: string | null
          sent_to_accountant_at: string | null
          subtotal: number | null
          supplier: string
          updated_at: string | null
          user_id: string | null
          vat_amount: number | null
          vat_rate: number | null
        }
        Insert: {
          import_fingerprint?: string | null
          amount: number
          amount_base?: number | null
          attachment_url?: string | null
          category?: string | null
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          date: string
          file_size?: number | null
          file_url?: string | null
          gig_id?: string | null
          id?: string
          reimbursement_payer_name?: string | null
          is_private?: boolean
          notes?: string | null
          sent_to_accountant_at?: string | null
          subtotal?: number | null
          supplier: string
          updated_at?: string | null
          user_id?: string | null
          vat_amount?: number | null
          vat_rate?: number | null
        }
        Update: {
          import_fingerprint?: string | null
          amount?: number
          amount_base?: number | null
          attachment_url?: string | null
          category?: string | null
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          date?: string
          file_size?: number | null
          file_url?: string | null
          gig_id?: string | null
          id?: string
          reimbursement_payer_name?: string | null
          is_private?: boolean
          notes?: string | null
          sent_to_accountant_at?: string | null
          subtotal?: number | null
          supplier?: string
          updated_at?: string | null
          user_id?: string | null
          vat_amount?: number | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: 'expenses_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'expenses_gig_id_fkey'
            columns: ['gig_id']
            isOneToOne: false
            referencedRelation: 'gigs'
            referencedColumns: ['id']
          },
        ]
      }
      gig_attachments: {
        Row: {
          category: string | null
          company_id: string | null
          file_name: string
          file_path: string
          file_size: number | null
          file_type: string | null
          gig_id: string
          id: string
          invoice_id: string | null
          uploaded_at: string | null
          user_id: string | null
        }
        Insert: {
          category?: string | null
          company_id?: string | null
          file_name: string
          file_path: string
          file_size?: number | null
          file_type?: string | null
          gig_id: string
          id?: string
          invoice_id?: string | null
          uploaded_at?: string | null
          user_id?: string | null
        }
        Update: {
          category?: string | null
          company_id?: string | null
          file_name?: string
          file_path?: string
          file_size?: number | null
          file_type?: string | null
          gig_id?: string
          id?: string
          invoice_id?: string | null
          uploaded_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'gig_attachments_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gig_attachments_gig_id_fkey'
            columns: ['gig_id']
            isOneToOne: false
            referencedRelation: 'gigs'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gig_attachments_invoice_id_fkey'
            columns: ['invoice_id']
            isOneToOne: false
            referencedRelation: 'invoices'
            referencedColumns: ['id']
          },
        ]
      }
      gig_dates: {
        Row: {
          company_id: string | null
          created_at: string | null
          date: string
          gig_id: string
          id: string
          schedule_text: string | null
          sessions: Json | null
          user_id: string | null
          venue: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string | null
          date: string
          gig_id: string
          id?: string
          schedule_text?: string | null
          sessions?: Json | null
          user_id?: string | null
          venue?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string | null
          date?: string
          gig_id?: string
          id?: string
          schedule_text?: string | null
          sessions?: Json | null
          user_id?: string | null
          venue?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'gig_dates_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gig_dates_gig_id_fkey'
            columns: ['gig_id']
            isOneToOne: false
            referencedRelation: 'gigs'
            referencedColumns: ['id']
          },
        ]
      }
      gig_types: {
        Row: {
          color: string | null
          company_id: string | null
          created_at: string | null
          default_description: string | null
          id: string
          is_default: boolean | null
          name: string
          name_en: string | null
          user_id: string | null
          vat_rate: number
        }
        Insert: {
          color?: string | null
          company_id?: string | null
          created_at?: string | null
          default_description?: string | null
          id?: string
          is_default?: boolean | null
          name: string
          name_en?: string | null
          user_id?: string | null
          vat_rate: number
        }
        Update: {
          color?: string | null
          company_id?: string | null
          created_at?: string | null
          default_description?: string | null
          id?: string
          is_default?: boolean | null
          name?: string
          name_en?: string | null
          user_id?: string | null
          vat_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: 'gig_types_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      gigs: {
        Row: {
          calendar_event_id: string | null
          client_id: string | null
          company_id: string | null
          created_at: string | null
          currency: string | null
          date: string
          email_source: string | null
          end_date: string | null
          exchange_rate: number | null
          fee: number | null
          fee_base: number | null
          gig_type_id: string
          id: string
          invoice_notes: string | null
          notes: string | null
          position_id: string | null
          project_name: string | null
          response_date: string | null
          response_deadline: string | null
          start_date: string | null
          status: Database['public']['Enums']['gig_status'] | null
          total_days: number | null
          travel_expense: number | null
          travel_expense_base: number | null
          updated_at: string | null
          user_id: string | null
          venue: string | null
        }
        Insert: {
          calendar_event_id?: string | null
          client_id?: string | null
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          date: string
          email_source?: string | null
          end_date?: string | null
          exchange_rate?: number | null
          fee?: number | null
          fee_base?: number | null
          gig_type_id: string
          id?: string
          invoice_notes?: string | null
          notes?: string | null
          position_id?: string | null
          project_name?: string | null
          response_date?: string | null
          response_deadline?: string | null
          start_date?: string | null
          status?: Database['public']['Enums']['gig_status'] | null
          total_days?: number | null
          travel_expense?: number | null
          travel_expense_base?: number | null
          updated_at?: string | null
          user_id?: string | null
          venue?: string | null
        }
        Update: {
          calendar_event_id?: string | null
          client_id?: string | null
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          date?: string
          email_source?: string | null
          end_date?: string | null
          exchange_rate?: number | null
          fee?: number | null
          fee_base?: number | null
          gig_type_id?: string
          id?: string
          invoice_notes?: string | null
          notes?: string | null
          position_id?: string | null
          project_name?: string | null
          response_date?: string | null
          response_deadline?: string | null
          start_date?: string | null
          status?: Database['public']['Enums']['gig_status'] | null
          total_days?: number | null
          travel_expense?: number | null
          travel_expense_base?: number | null
          updated_at?: string | null
          user_id?: string | null
          venue?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'gigs_client_id_fkey'
            columns: ['client_id']
            isOneToOne: false
            referencedRelation: 'clients'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gigs_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gigs_gig_type_id_fkey'
            columns: ['gig_type_id']
            isOneToOne: false
            referencedRelation: 'gig_types'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'gigs_position_id_fkey'
            columns: ['position_id']
            isOneToOne: false
            referencedRelation: 'positions'
            referencedColumns: ['id']
          },
        ]
      }
      instrument_categories: {
        Row: {
          created_at: string | null
          id: string
          name: string
          name_en: string | null
          slug: string
          sort_order: number
        }
        Insert: {
          created_at?: string | null
          id?: string
          name: string
          name_en?: string | null
          slug: string
          sort_order: number
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
          name_en?: string | null
          slug?: string
          sort_order?: number
        }
        Relationships: []
      }
      instruments: {
        Row: {
          category_id: string
          created_at: string | null
          id: string
          name: string
          sort_order: number
        }
        Insert: {
          category_id: string
          created_at?: string | null
          id?: string
          name: string
          sort_order: number
        }
        Update: {
          category_id?: string
          created_at?: string | null
          id?: string
          name?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: 'instruments_category_id_fkey'
            columns: ['category_id']
            isOneToOne: false
            referencedRelation: 'instrument_categories'
            referencedColumns: ['id']
          },
        ]
      }
      invitation_codes: {
        Row: {
          code: string
          created_at: string | null
          created_by: string | null
          expires_at: string | null
          id: string
          max_uses: number | null
          use_count: number | null
          used_at: string | null
          used_by: string | null
        }
        Insert: {
          code: string
          created_at?: string | null
          created_by?: string | null
          expires_at?: string | null
          id?: string
          max_uses?: number | null
          use_count?: number | null
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          code?: string
          created_at?: string | null
          created_by?: string | null
          expires_at?: string | null
          id?: string
          max_uses?: number | null
          use_count?: number | null
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: []
      }
      invoice_gigs: {
        Row: {
          company_id: string | null
          created_at: string | null
          gig_id: string
          id: string
          invoice_id: string
          user_id: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string | null
          gig_id: string
          id?: string
          invoice_id: string
          user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string | null
          gig_id?: string
          id?: string
          invoice_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'invoice_gigs_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'invoice_gigs_gig_id_fkey'
            columns: ['gig_id']
            isOneToOne: false
            referencedRelation: 'gigs'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'invoice_gigs_invoice_id_fkey'
            columns: ['invoice_id']
            isOneToOne: false
            referencedRelation: 'invoices'
            referencedColumns: ['id']
          },
        ]
      }
      invoice_lines: {
        Row: {
          amount: number
          company_id: string | null
          created_at: string | null
          description: string
          id: string
          invoice_id: string
          is_vat_exempt: boolean | null
          sort_order: number | null
          user_id: string | null
          vat_rate: number | null
        }
        Insert: {
          amount: number
          company_id?: string | null
          created_at?: string | null
          description: string
          id?: string
          invoice_id: string
          is_vat_exempt?: boolean | null
          sort_order?: number | null
          user_id?: string | null
          vat_rate?: number | null
        }
        Update: {
          amount?: number
          company_id?: string | null
          created_at?: string | null
          description?: string
          id?: string
          invoice_id?: string
          is_vat_exempt?: boolean | null
          sort_order?: number | null
          user_id?: string | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: 'invoice_lines_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'invoice_lines_invoice_id_fkey'
            columns: ['invoice_id']
            isOneToOne: false
            referencedRelation: 'invoices'
            referencedColumns: ['id']
          },
        ]
      }
      invoice_reminders: {
        Row: {
          created_at: string
          id: string
          invoice_id: string
          message: string | null
          reminder_number: number
          sent_at: string
          sent_to: string
          subject: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          invoice_id: string
          message?: string | null
          reminder_number?: number
          sent_at?: string
          sent_to: string
          subject: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          invoice_id?: string
          message?: string | null
          reminder_number?: number
          sent_at?: string
          sent_to?: string
          subject?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'invoice_reminders_invoice_id_fkey'
            columns: ['invoice_id']
            isOneToOne: false
            referencedRelation: 'invoices'
            referencedColumns: ['id']
          },
        ]
      }
      invoices: {
        Row: {
          import_fingerprint: string | null
          content_revision: number
          totals_overridden: boolean
          client_id: string
          company_id: string | null
          created_at: string | null
          currency: string | null
          customer_vat_number: string | null
          due_date: string
          exchange_rate: number | null
          gig_id: string | null
          id: string
          imported_from_pdf: boolean | null
          invoice_date: string
          invoice_number: number
          notes: string | null
          original_pdf_url: string | null
          paid_date: string | null
          pdf_url: string | null
          reference_person_override: string | null
          reverse_charge: boolean | null
          sent_date: string | null
          sent_to_accountant_at: string | null
          status: Database['public']['Enums']['invoice_status'] | null
          subtotal: number
          total: number
          total_base: number | null
          updated_at: string | null
          user_id: string | null
          vat_amount: number
          vat_rate: number
        }
        Insert: {
          import_fingerprint?: string | null
          content_revision?: number
          totals_overridden?: boolean
          client_id: string
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          customer_vat_number?: string | null
          due_date: string
          exchange_rate?: number | null
          gig_id?: string | null
          id?: string
          imported_from_pdf?: boolean | null
          invoice_date: string
          invoice_number: number
          notes?: string | null
          original_pdf_url?: string | null
          paid_date?: string | null
          pdf_url?: string | null
          reference_person_override?: string | null
          reverse_charge?: boolean | null
          sent_date?: string | null
          sent_to_accountant_at?: string | null
          status?: Database['public']['Enums']['invoice_status'] | null
          subtotal: number
          total: number
          total_base?: number | null
          updated_at?: string | null
          user_id?: string | null
          vat_amount: number
          vat_rate: number
        }
        Update: {
          import_fingerprint?: string | null
          content_revision?: number
          totals_overridden?: boolean
          client_id?: string
          company_id?: string | null
          created_at?: string | null
          currency?: string | null
          customer_vat_number?: string | null
          due_date?: string
          exchange_rate?: number | null
          gig_id?: string | null
          id?: string
          imported_from_pdf?: boolean | null
          invoice_date?: string
          invoice_number?: number
          notes?: string | null
          original_pdf_url?: string | null
          paid_date?: string | null
          pdf_url?: string | null
          reference_person_override?: string | null
          reverse_charge?: boolean | null
          sent_date?: string | null
          sent_to_accountant_at?: string | null
          status?: Database['public']['Enums']['invoice_status'] | null
          subtotal?: number
          total?: number
          total_base?: number | null
          updated_at?: string | null
          user_id?: string | null
          vat_amount?: number
          vat_rate?: number
        }
        Relationships: [
          {
            foreignKeyName: 'invoices_client_id_fkey'
            columns: ['client_id']
            isOneToOne: false
            referencedRelation: 'clients'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'invoices_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'invoices_gig_id_fkey'
            columns: ['gig_id']
            isOneToOne: false
            referencedRelation: 'gigs'
            referencedColumns: ['id']
          },
        ]
      }
      organization_members: {
        Row: {
          id: string
          joined_at: string | null
          organization_id: string
          role: string | null
          user_id: string
        }
        Insert: {
          id?: string
          joined_at?: string | null
          organization_id: string
          role?: string | null
          user_id: string
        }
        Update: {
          id?: string
          joined_at?: string | null
          organization_id?: string
          role?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'organization_members_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      organizations: {
        Row: {
          category: string | null
          created_at: string | null
          id: string
          name: string
          notes: string | null
          updated_at: string | null
        }
        Insert: {
          category?: string | null
          created_at?: string | null
          id?: string
          name: string
          notes?: string | null
          updated_at?: string | null
        }
        Update: {
          category?: string | null
          created_at?: string | null
          id?: string
          name?: string
          notes?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      platform_config: {
        Row: {
          key: string
          updated_at: string | null
          value: string
        }
        Insert: {
          key: string
          updated_at?: string | null
          value: string
        }
        Update: {
          key?: string
          updated_at?: string | null
          value?: string
        }
        Relationships: []
      }
      positions: {
        Row: {
          company_id: string | null
          created_at: string | null
          id: string
          name: string
          sort_order: number | null
          user_id: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string | null
          id?: string
          name: string
          sort_order?: number | null
          user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string | null
          id?: string
          name?: string
          sort_order?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'positions_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      sponsor_impressions: {
        Row: {
          created_at: string | null
          id: string
          impression_type: string | null
          invoice_id: string | null
          sponsor_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          impression_type?: string | null
          invoice_id?: string | null
          sponsor_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          impression_type?: string | null
          invoice_id?: string | null
          sponsor_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'sponsor_impressions_invoice_id_fkey'
            columns: ['invoice_id']
            isOneToOne: false
            referencedRelation: 'invoices'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'sponsor_impressions_sponsor_id_fkey'
            columns: ['sponsor_id']
            isOneToOne: false
            referencedRelation: 'sponsors'
            referencedColumns: ['id']
          },
        ]
      }
      sponsors: {
        Row: {
          active: boolean | null
          created_at: string | null
          display_prefix: string | null
          id: string
          instrument_category_id: string
          logo_url: string | null
          name: string
          priority: number | null
          tagline: string | null
          target_cities: string[] | null
          target_city: string | null
          target_country: string | null
          updated_at: string | null
          website_url: string | null
        }
        Insert: {
          active?: boolean | null
          created_at?: string | null
          display_prefix?: string | null
          id?: string
          instrument_category_id: string
          logo_url?: string | null
          name: string
          priority?: number | null
          tagline?: string | null
          target_cities?: string[] | null
          target_city?: string | null
          target_country?: string | null
          updated_at?: string | null
          website_url?: string | null
        }
        Update: {
          active?: boolean | null
          created_at?: string | null
          display_prefix?: string | null
          id?: string
          instrument_category_id?: string
          logo_url?: string | null
          name?: string
          priority?: number | null
          tagline?: string | null
          target_cities?: string[] | null
          target_city?: string | null
          target_country?: string | null
          updated_at?: string | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'sponsors_instrument_category_id_fkey'
            columns: ['instrument_category_id']
            isOneToOne: false
            referencedRelation: 'instrument_categories'
            referencedColumns: ['id']
          },
        ]
      }
      subscriptions: {
        Row: {
          admin_override: boolean | null
          apple_product_id: string | null
          apple_transaction_id: string | null
          cancel_at_period_end: boolean | null
          company_id: string | null
          created_at: string | null
          current_period_end: string | null
          current_period_start: string | null
          id: string
          payment_provider: string
          pending_plan: string | null
          plan: Database['public']['Enums']['subscription_plan']
          status: Database['public']['Enums']['subscription_status']
          stripe_customer_id: string | null
          stripe_price_id: string | null
          stripe_subscription_id: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          admin_override?: boolean | null
          apple_product_id?: string | null
          apple_transaction_id?: string | null
          cancel_at_period_end?: boolean | null
          company_id?: string | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          payment_provider?: string
          pending_plan?: string | null
          plan?: Database['public']['Enums']['subscription_plan']
          status?: Database['public']['Enums']['subscription_status']
          stripe_customer_id?: string | null
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          admin_override?: boolean | null
          apple_product_id?: string | null
          apple_transaction_id?: string | null
          cancel_at_period_end?: boolean | null
          company_id?: string | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          payment_provider?: string
          pending_plan?: string | null
          plan?: Database['public']['Enums']['subscription_plan']
          status?: Database['public']['Enums']['subscription_status']
          stripe_customer_id?: string | null
          stripe_price_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'subscriptions_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      supplier_aliases: {
        Row: {
          alias: string
          canonical: string
          company_id: string
          created_at: string | null
          id: string
        }
        Insert: {
          alias: string
          canonical: string
          company_id?: string
          created_at?: string | null
          id?: string
        }
        Update: {
          alias?: string
          canonical?: string
          company_id?: string
          created_at?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'supplier_aliases_company_id_fkey'
            columns: ['company_id']
            isOneToOne: false
            referencedRelation: 'companies'
            referencedColumns: ['id']
          },
        ]
      }
      usage_tracking: {
        Row: {
          created_at: string | null
          email_send_count: number | null
          id: string
          invoice_count: number
          month: number
          receipt_scan_count: number
          updated_at: string | null
          user_id: string
          year: number
        }
        Insert: {
          created_at?: string | null
          email_send_count?: number | null
          id?: string
          invoice_count?: number
          month: number
          receipt_scan_count?: number
          updated_at?: string | null
          user_id: string
          year: number
        }
        Update: {
          created_at?: string | null
          email_send_count?: number | null
          id?: string
          invoice_count?: number
          month?: number
          receipt_scan_count?: number
          updated_at?: string | null
          user_id?: string
          year?: number
        }
        Relationships: []
      }
      user_categories: {
        Row: {
          category_id: string
          created_at: string | null
          id: string
          user_id: string
        }
        Insert: {
          category_id: string
          created_at?: string | null
          id?: string
          user_id: string
        }
        Update: {
          category_id?: string
          created_at?: string | null
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'user_categories_category_id_fkey'
            columns: ['category_id']
            isOneToOne: false
            referencedRelation: 'instrument_categories'
            referencedColumns: ['id']
          },
        ]
      }
      user_instruments: {
        Row: {
          created_at: string | null
          id: string
          instrument_id: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          instrument_id: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          instrument_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'user_instruments_instrument_id_fkey'
            columns: ['instrument_id']
            isOneToOne: false
            referencedRelation: 'instruments'
            referencedColumns: ['id']
          },
        ]
      }
      user_sessions: {
        Row: {
          created_at: string | null
          ended_at: string | null
          id: string
          ip_address: unknown
          last_active_at: string | null
          started_at: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          ended_at?: string | null
          id?: string
          ip_address?: unknown
          last_active_at?: string | null
          started_at?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          ended_at?: string | null
          id?: string
          ip_address?: unknown
          last_active_at?: string | null
          started_at?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      complete_paid_owner_restart: {
        Args: {
          p_offer: string
          p_attempt: string
          p_previous: string
          p_contract: string
          p_customer: string
          p_price: string
          p_start: string
          p_end: string
        }
        Returns: boolean
      }
      complete_renewed_business_handover: {
        Args: { p_offer: string; p_contract: string; p_confirmed_intent: string; p_start: string; p_end: string }
        Returns: boolean
      }
      commit_business_handover: {
        Args: { p_offer: string; p_contract: string; p_confirmed_intent: string; p_finish: boolean }
        Returns: boolean
      }
      nominate_business_owner: { Args: { p_company: string; p_successor: string }; Returns: string }
      respond_business_owner_offer: { Args: { p_offer: string; p_accept: boolean }; Returns: undefined }
      refresh_stripe_checkout_preparation: { Args: { p_user_id: string; p_attempt_id: string }; Returns: boolean }
      claim_subscription_purchase: {
        Args: { p_user_id: string; p_attempt_id: string; p_provider: string; p_prepare: boolean }
        Returns: boolean
      }
      activate_subscription_purchase: {
        Args: { p_user_id: string; p_attempt_id: string; p_provider: string }
        Returns: boolean
      }
      legacy_original_digest: { Args: { p_invoice: string; p_path: string }; Returns: string | null }
      verified_legacy_original: { Args: { p_invoice: string; p_path: string }; Returns: boolean }
      may_read_api_gig_file: {
        Args: { p_user: string; p_gig: string; p_attachment: string; p_path: string }
        Returns: boolean
      }
      authorize_api_gig_file: {
        Args: { p_user: string; p_gig: string; p_attachment?: string; p_path?: string }
        Returns: boolean
      }
      authorize_import_identity: {
        Args: { p_id: string; p_fingerprint: string; p_user: string; p_company: string; p_table: string }
        Returns: undefined
      }
      reserve_standard_team_capacity: {
        Args: { p_owner: string; p_contract: string; p_max_price: string }
        Returns: boolean
      }
      reserve_subscription_purchase: {
        Args: { p_user_id: string; p_attempt_id: string; p_provider: string }
        Returns: boolean
      }
      release_subscription_purchase: {
        Args: { p_user_id: string; p_attempt_id: string; p_provider: string }
        Returns: boolean
      }
      restore_verified_apple_subscription: {
        Args: { p_user_id: string; p_original_id: string; p_signed_at: number; p_patch: Json }
        Returns: Json
      }
      apply_verified_apple_subscription: {
        Args: { p_user_id: string; p_original_id: string; p_signed_at: number; p_patch: Json }
        Returns: Json
      }
      account_deletion_billing: { Args: { p_user_id: string; p_token: string }; Returns: Json }
      acknowledge_apple_account_deletion: {
        Args: { p_user_id: string; p_token: string; p_confirmed: boolean }
        Returns: Json
      }
      issue_account_deletion_receipt: { Args: { p_user_id: string; p_token_hash: string }; Returns: boolean }
      check_account_deletion_receipt: { Args: { p_token_hash: string }; Returns: Json }
      claim_account_deletion: { Args: { p_user_id: string }; Returns: Json }
      freeze_account_deletion: { Args: { p_user_id: string; p_token: string }; Returns: Json }
      account_deletion_files: { Args: { p_user_id: string; p_token: string; p_files?: Json }; Returns: Json }
      purge_account_deletion_data: { Args: { p_user_id: string; p_token: string }; Returns: boolean }
      advance_account_deletion: { Args: { p_user_id: string; p_token: string; p_expected_step: number }; Returns: Json }

      admin_invoice_mail_dispatch: { Args: { p_actor: string; p_id: string }; Returns: Json }
      admin_confirm_invoice_mail: {
        Args: { p_actor: string; p_id: string; p_provider_id: string; p_input_hash: string; p_evidence_hash: string }
        Returns: boolean
      }
      find_invoice_mail_dispatch: {
        Args: { p_id: string; p_user_id: string; p_invoice_id: string; p_kind: string }
        Returns: Json
      }
      complete_invoice_mail_archive: { Args: { p_id: string; p_user_id: string }; Returns: boolean }
      prepare_invoice_mail_dispatch: {
        Args: {
          p_id: string
          p_user_id: string
          p_invoice_id: string
          p_kind: string
          p_input_hash: string
          p_payload: Json
        }
        Returns: Json
      }
      claim_invoice_mail_with_archive: {
        Args: { p_id: string; p_user_id: string; p_limit: number; p_storage_limit: number }
        Returns: Json
      }
      claim_invoice_mail_dispatch: { Args: { p_id: string; p_user_id: string; p_limit: number }; Returns: Json }
      accept_invoice_mail_dispatch: {
        Args: { p_id: string; p_user_id: string; p_provider_message_id: string }
        Returns: boolean
      }
      reconcile_invoice_mail_dispatch: { Args: { p_id: string; p_user_id: string }; Returns: Json }
      record_accepted_reminder: {
        Args: {
          p_user_id: string
          p_invoice_id: string
          p_provider_message_id: string
          p_sent_to: string
          p_subject: string
          p_message: string | null
        }
        Returns: { id: string; reminder_number: number; replayed: boolean }
      }
      pending_abandoned_receipt_cleanup: { Args: { p_user_id: string }; Returns: Json }
      begin_abandoned_receipt_cleanup: { Args: { p_user_id: string; p_operation_id: string }; Returns: string | null }
      finish_abandoned_receipt_cleanup: { Args: { p_user_id: string; p_operation_id: string }; Returns: boolean }
      confirm_external_receipt_upload: { Args: { p_user_id: string; p_operation_id: string }; Returns: boolean }
      pending_abandoned_document_cleanup: { Args: { p_user_id: string }; Returns: Json }
      begin_abandoned_document_cleanup: { Args: { p_user_id: string; p_operation_id: string }; Returns: string | null }
      finish_abandoned_document_cleanup: { Args: { p_user_id: string; p_operation_id: string }; Returns: boolean }
      import_invoice_with_client: {
        Args: { p_invoice: Json; p_new_client_name: string | null; p_gig_ids?: string[] | null }
        Returns: { id: string; client_id: string }
      }
      link_invoice_gigs: { Args: { p_invoice_id: string; p_gig_ids: string[] }; Returns: number }
      allocate_import_invoice_number: { Args: { p_company_id: string; p_requested: number | null }; Returns: number }
      confirm_external_document_upload: { Args: { p_user_id: string; p_operation_id: string }; Returns: boolean }
      reconcile_stored_document_operations: { Args: { p_user_id: string }; Returns: number }
      reserve_operation_storage: {
        Args: { p_user_id: string; p_operation_id: string; p_bytes: number; p_limit: number }
        Returns: boolean
      }
      storage_usage_bytes: { Args: { p_user_id: string }; Returns: number }
      increment_server_usage: { Args: { p_user_id: string; p_type: string; p_limit?: number }; Returns: boolean }
      pending_receipt_retirements: { Args: { p_user_id: string; p_exclude_url?: string | null }; Returns: Json }
      begin_receipt_file_retirement: { Args: { p_path: string }; Returns: boolean }
      finish_receipt_file_retirement: { Args: { p_path: string }; Returns: boolean }
      receipt_file_references: { Args: Record<PropertyKey, never>; Returns: Json }
      confirm_saved_receipt_operation: {
        Args: { p_user_id: string; p_expense_id: string; p_path: string; p_url: string }
        Returns: boolean
      }
      record_account_external_file: {
        Args: { p_user_id: string; p_operation_id: string; p_company_id: string; p_bucket: string; p_path: string }
        Returns: boolean
      }
      begin_account_external_operation: {
        Args: { p_user_id: string; p_kind: string }
        Returns: string
      }
      finish_account_external_operation: {
        Args: { p_user_id: string; p_operation_id: string; p_confirmed: boolean }
        Returns: boolean
      }
      account_deletion_file_references: {
        Args: { p_user_id: string; p_token: string }
        Returns: Json
      }
      reject_admin_setup_request: {
        Args: { p_request_id: string; p_admin_id: string; p_code: string }
        Returns: boolean
      }
      register_admin_setup_request: {
        Args: {
          p_request_id: string
          p_admin_id: string
          p_email: string
          p_company_name: string
          p_owner_user_id: string | null
          p_mode: string
        }
        Returns: boolean
      }
      admin_setup_recovery: {
        Args: { p_admin_id: string }
        Returns: {
          request_id: string
          user_id: string | null
          email: string
          company_name: string
          owner_user_id: string | null
          mode: string
          created_at: string
        }[]
      }
      complete_admin_user_setup: {
        Args: {
          p_admin_id: string
          p_user_id: string
          p_email: string
          p_company_name: string
          p_owner_user_id?: string | null
        }
        Returns: boolean
      }
      complete_member_setup: {
        Args: { p_user_id: string; p_payload: Json }
        Returns: Json
      }
      complete_onboarding: {
        Args: { p_user_id: string; p_payload: Json }
        Returns: Json
      }
      accept_company_invitation: {
        Args: { invitation_token: string }
        Returns: Json
      }
      admin_set_user_tier: {
        Args: {
          admin_uid: string
          new_plan: Database['public']['Enums']['subscription_plan']
          target_user_id: string
        }
        Returns: boolean
      }
      admin_user_stats: {
        Args: { p_user_ids: string[] }
        Returns: {
          client_count: number
          expense_count: number
          gig_count: number
          gig_type_count: number
          invoice_count: number
          position_count: number
          user_id: string
        }[]
      }
      claim_orphaned_data: { Args: { uid: string }; Returns: undefined }
      company_gig_visibility: { Args: { cid: string }; Returns: string }
      count_by_user: {
        Args: { table_name: string; user_ids: string[] }
        Returns: {
          count: number
          user_id: string
        }[]
      }
      create_client: {
        Args: {
          p_address?: string
          p_client_code?: string
          p_company_id: string
          p_country_code?: string
          p_email?: string
          p_invoice_language?: string
          p_name: string
          p_notes?: string
          p_org_number?: string
          p_payment_terms?: number
          p_reference_person?: string
          p_user_id: string
          p_vat_number?: string
        }
        Returns: string
      }
      update_api_gig_with_dates: {
        Args: { p_user_id: string; p_id: string; p_gig: Json; p_dates?: string[] }
        Returns: Json
      }
      create_api_gig_with_dates: {
        Args: { p_user_id: string; p_gig: Json; p_dates: string[] }
        Returns: Json
      }
      reorder_positions: {
        Args: { p_ids: string[] }
        Returns: number
      }
      mark_invoice_paid: {
        Args: { p_invoice_id: string; p_paid_date: string }
        Returns: string
      }
      edit_invoice_with_lines: {
        Args: { p_id: string; p_revision: number; p_invoice: Json; p_lines: Json; p_override_totals: boolean }
        Returns: Json
      }
      delete_invoice_with_links: {
        Args: { p_invoice_id: string }
        Returns: string
      }
      create_invoice_with_lines: {
        Args: { p_invoice: Json; p_lines: Json; p_gig_ids: string[]; p_request_id: string }
        Returns: string
      }
      save_gig_with_dates: {
        Args: { p_id: string | null; p_gig: Json; p_dates: Json }
        Returns: string
      }
      create_gig: {
        Args: {
          p_client_id?: string
          p_company_id: string
          p_currency?: string
          p_date: string
          p_end_date?: string
          p_fee?: number
          p_gig_type_id: string
          p_invoice_notes?: string
          p_notes?: string
          p_position_id?: string
          p_project_name?: string
          p_response_deadline?: string
          p_start_date?: string
          p_status?: Database['public']['Enums']['gig_status']
          p_travel_expense?: number
          p_user_id: string
          p_venue?: string
        }
        Returns: string
      }
      get_next_invoice_number: { Args: { cid: string }; Returns: number }
      get_user_company_id: { Args: never; Returns: string }
      is_admin: { Args: { uid: string }; Returns: boolean }
      is_company_member: { Args: { cid: string }; Returns: boolean }
      use_invitation_code: {
        Args: { code_value: string; uid: string }
        Returns: boolean
      }
    }
    Enums: {
      gig_status:
        | 'tentative'
        | 'pending'
        | 'accepted'
        | 'declined'
        | 'completed'
        | 'invoiced'
        | 'paid'
        | 'draft'
        | 'cancelled'
      invoice_status: 'draft' | 'sent' | 'paid' | 'overdue'
      subscription_plan: 'free' | 'pro' | 'team'
      subscription_status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete'
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      gig_status: [
        'tentative',
        'pending',
        'accepted',
        'declined',
        'completed',
        'invoiced',
        'paid',
        'draft',
        'cancelled',
      ],
      invoice_status: ['draft', 'sent', 'paid', 'overdue'],
      subscription_plan: ['free', 'pro', 'team'],
      subscription_status: ['active', 'canceled', 'past_due', 'trialing', 'incomplete'],
    },
  },
} as const
