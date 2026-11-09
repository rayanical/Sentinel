export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      plaid_baseline_candidates: {
        Row: {
          user_id: string;
          plaid_item_id: string;
          plaid_transaction_id: string;
          lineage_key: string;
          fingerprint: string;
          change_type: string;
          timing: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          plaid_item_id: string;
          plaid_transaction_id: string;
          lineage_key: string;
          fingerprint: string;
          change_type: string;
          timing: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["plaid_baseline_candidates"]["Insert"]
        >;
        Relationships: [];
      };
      demo_transaction_context: {
        Row: {
          marker: string;
          user_id: string;
          plaid_item_id: string;
          authorized_at: string;
          city: string | null;
          region: string | null;
          country: string | null;
          payment_channel: string | null;
          merchant_website: string | null;
          created_at: string;
        };
        Insert: {
          marker: string;
          user_id: string;
          plaid_item_id: string;
          authorized_at: string;
          city?: string | null;
          region?: string | null;
          country?: string | null;
          payment_channel?: string | null;
          merchant_website?: string | null;
          created_at?: string;
        };
        Update: {
          marker?: string;
          user_id?: string;
          plaid_item_id?: string;
          authorized_at?: string;
          city?: string | null;
          region?: string | null;
          country?: string | null;
          payment_channel?: string | null;
          merchant_website?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      gmail_send_approvals: {
        Row: {
          id: string;
          user_id: string;
          draft_id: string;
          message_id: string;
          recipient: string;
          subject: string;
          body: string;
          chat_id: string | null;
          telegram_message_id: string | null;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          draft_id: string;
          message_id: string;
          recipient: string;
          subject: string;
          body: string;
          chat_id?: string | null;
          telegram_message_id?: string | null;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          draft_id?: string;
          message_id?: string;
          recipient?: string;
          subject?: string;
          body?: string;
          chat_id?: string | null;
          telegram_message_id?: string | null;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      audit_logs: {
        Row: {
          action: string;
          created_at: string;
          entity_id: string | null;
          entity_type: string | null;
          id: string;
          metadata: Json;
          user_id: string | null;
        };
        Insert: {
          action: string;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          metadata?: Json;
          user_id?: string | null;
        };
        Update: {
          action?: string;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string | null;
          id?: string;
          metadata?: Json;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "audit_logs_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      conversation_messages: {
        Row: {
          content: string;
          created_at: string;
          id: string;
          metadata: Json;
          role: string;
          thread_id: string;
          user_id: string;
        };
        Insert: {
          content: string;
          created_at?: string;
          id?: string;
          metadata?: Json;
          role: string;
          thread_id: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          id?: string;
          metadata?: Json;
          role?: string;
          thread_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "conversation_messages_thread_id_fkey";
            columns: ["thread_id"];
            isOneToOne: false;
            referencedRelation: "conversation_threads";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversation_messages_thread_user_fk";
            columns: ["thread_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "conversation_threads";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "conversation_messages_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      telegram_webhook_updates: {
        Row: {
          received_at: string;
          update_id: number;
        };
        Insert: {
          received_at?: string;
          update_id: number;
        };
        Update: {
          received_at?: string;
          update_id?: number;
        };
        Relationships: [];
      };
      conversation_threads: {
        Row: {
          channel: string;
          created_at: string;
          external_id: string | null;
          id: string;
          last_message_at: string | null;
          metadata: Json;
          summary: string | null;
          title: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          channel: string;
          created_at?: string;
          external_id?: string | null;
          id?: string;
          last_message_at?: string | null;
          metadata?: Json;
          summary?: string | null;
          title?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          channel?: string;
          created_at?: string;
          external_id?: string | null;
          id?: string;
          last_message_at?: string | null;
          metadata?: Json;
          summary?: string | null;
          title?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "conversation_threads_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      investigations: {
        Row: {
          assessment: string | null;
          completed_at: string | null;
          confidence: string | null;
          created_at: string;
          eve_session_id: string | null;
          id: string;
          metadata: Json;
          result: Json | null;
          status: string;
          summary: string | null;
          transaction_id: string | null;
          trigger_type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          assessment?: string | null;
          completed_at?: string | null;
          confidence?: string | null;
          created_at?: string;
          eve_session_id?: string | null;
          id?: string;
          metadata?: Json;
          result?: Json | null;
          status?: string;
          summary?: string | null;
          transaction_id?: string | null;
          trigger_type?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          assessment?: string | null;
          completed_at?: string | null;
          confidence?: string | null;
          created_at?: string;
          eve_session_id?: string | null;
          id?: string;
          metadata?: Json;
          result?: Json | null;
          status?: string;
          summary?: string | null;
          transaction_id?: string | null;
          trigger_type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "investigations_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "investigations_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      memories: {
        Row: {
          content: string;
          created_at: string;
          id: string;
          kind: string;
          metadata: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          content: string;
          created_at?: string;
          id?: string;
          kind?: string;
          metadata?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          metadata?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "memories_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      plaid_accounts: {
        Row: {
          balances: Json;
          created_at: string;
          id: string;
          iso_currency_code: string | null;
          mask: string | null;
          metadata: Json;
          name: string;
          official_name: string | null;
          plaid_account_id: string;
          plaid_item_id: string;
          subtype: string | null;
          type: string;
          unofficial_currency_code: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          balances?: Json;
          created_at?: string;
          id?: string;
          iso_currency_code?: string | null;
          mask?: string | null;
          metadata?: Json;
          name: string;
          official_name?: string | null;
          plaid_account_id: string;
          plaid_item_id: string;
          subtype?: string | null;
          type: string;
          unofficial_currency_code?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          balances?: Json;
          created_at?: string;
          id?: string;
          iso_currency_code?: string | null;
          mask?: string | null;
          metadata?: Json;
          name?: string;
          official_name?: string | null;
          plaid_account_id?: string;
          plaid_item_id?: string;
          subtype?: string | null;
          type?: string;
          unofficial_currency_code?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "plaid_accounts_item_user_fk";
            columns: ["plaid_item_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "plaid_items";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "plaid_accounts_plaid_item_id_fkey";
            columns: ["plaid_item_id"];
            isOneToOne: false;
            referencedRelation: "plaid_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "plaid_accounts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      proactive_investigation_batches: {
        Row: {
          attempts: number;
          available_at: string;
          completed_at: string | null;
          created_at: string;
          cursor_start_key: string;
          delivered_at: string | null;
          delivery_status: string;
          failure_code: string | null;
          id: string;
          notification_decision: Json | null;
          eve_session_state: Json | null;
          lease_expires_at: string | null;
          lease_token: string | null;
          plaid_item_id: string;
          result_message: string | null;
          sync_key: string;
          started_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          attempts?: number;
          available_at?: string;
          completed_at?: string | null;
          created_at?: string;
          cursor_start_key: string;
          delivered_at?: string | null;
          delivery_status?: string;
          failure_code?: string | null;
          id?: string;
          notification_decision?: Json | null;
          eve_session_state?: Json | null;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          plaid_item_id: string;
          result_message?: string | null;
          sync_key: string;
          started_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["proactive_investigation_batches"]["Insert"]
        >;
        Relationships: [];
      };
      proactive_investigation_batch_items: {
        Row: {
          batch_id: string;
          change_type: string;
          created_at: string;
          finding: Json | null;
          fingerprint: string | null;
          investigation_id: string | null;
          lineage_key: string | null;
          plaid_transaction_id: string;
          status: string;
          transaction_id: string | null;
          transaction_snapshot: Json | null;
          updated_at: string;
        };
        Insert: {
          batch_id: string;
          change_type: string;
          created_at?: string;
          finding?: Json | null;
          fingerprint?: string | null;
          investigation_id?: string | null;
          lineage_key?: string | null;
          plaid_transaction_id: string;
          status?: string;
          transaction_id?: string | null;
          transaction_snapshot?: Json | null;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["proactive_investigation_batch_items"]["Insert"]
        >;
        Relationships: [];
      };
      plaid_item_secrets: {
        Row: {
          access_token: string;
          created_at: string;
          plaid_item_id: string;
          updated_at: string;
        };
        Insert: {
          access_token: string;
          created_at?: string;
          plaid_item_id: string;
          updated_at?: string;
        };
        Update: {
          access_token?: string;
          created_at?: string;
          plaid_item_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "plaid_item_secrets_plaid_item_id_fkey";
            columns: ["plaid_item_id"];
            isOneToOne: true;
            referencedRelation: "plaid_items";
            referencedColumns: ["id"];
          },
        ];
      };
      plaid_items: {
        Row: {
          history_baseline_completed_at: string | null;
          history_requested_days: number | null;
          created_at: string;
          id: string;
          institution_id: string | null;
          institution_name: string | null;
          item_error_at: string | null;
          item_error_code: string | null;
          item_error_message: string | null;
          last_webhook_at: string | null;
          metadata: Json;
          needs_update: boolean;
          plaid_item_id: string;
          status: string;
          sync_cursor: string | null;
          sync_lock_expires_at: string | null;
          sync_lock_token: string | null;
          transactions_last_synced_at: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          history_baseline_completed_at?: string | null;
          history_requested_days?: number | null;
          created_at?: string;
          id?: string;
          institution_id?: string | null;
          institution_name?: string | null;
          item_error_at?: string | null;
          item_error_code?: string | null;
          item_error_message?: string | null;
          last_webhook_at?: string | null;
          metadata?: Json;
          needs_update?: boolean;
          plaid_item_id: string;
          status?: string;
          sync_cursor?: string | null;
          sync_lock_expires_at?: string | null;
          sync_lock_token?: string | null;
          transactions_last_synced_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          history_baseline_completed_at?: string | null;
          history_requested_days?: number | null;
          created_at?: string;
          id?: string;
          institution_id?: string | null;
          institution_name?: string | null;
          item_error_at?: string | null;
          item_error_code?: string | null;
          item_error_message?: string | null;
          last_webhook_at?: string | null;
          metadata?: Json;
          needs_update?: boolean;
          plaid_item_id?: string;
          status?: string;
          sync_cursor?: string | null;
          sync_lock_expires_at?: string | null;
          sync_lock_token?: string | null;
          transactions_last_synced_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "plaid_items_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      plaid_webhook_events: {
        Row: {
          attempts: number;
          available_at: string;
          body_sha256: string;
          created_at: string;
          event_key: string;
          external_item_id: string | null;
          id: string;
          last_error: string | null;
          lock_token: string | null;
          locked_at: string | null;
          payload: Json;
          plaid_item_id: string | null;
          processed_at: string | null;
          status: string;
          updated_at: string;
          webhook_code: string;
          webhook_type: string;
        };
        Insert: {
          attempts?: number;
          available_at?: string;
          body_sha256: string;
          created_at?: string;
          event_key: string;
          external_item_id?: string | null;
          id?: string;
          last_error?: string | null;
          lock_token?: string | null;
          locked_at?: string | null;
          payload: Json;
          plaid_item_id?: string | null;
          processed_at?: string | null;
          status?: string;
          updated_at?: string;
          webhook_code: string;
          webhook_type: string;
        };
        Update: {
          attempts?: number;
          available_at?: string;
          body_sha256?: string;
          created_at?: string;
          event_key?: string;
          external_item_id?: string | null;
          id?: string;
          last_error?: string | null;
          lock_token?: string | null;
          locked_at?: string | null;
          payload?: Json;
          plaid_item_id?: string | null;
          processed_at?: string | null;
          status?: string;
          updated_at?: string;
          webhook_code?: string;
          webhook_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "plaid_webhook_events_plaid_item_id_fkey";
            columns: ["plaid_item_id"];
            isOneToOne: false;
            referencedRelation: "plaid_items";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          email: string | null;
          id: string;
          locale: string | null;
          metadata: Json;
          timezone: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id: string;
          locale?: string | null;
          metadata?: Json;
          timezone?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id?: string;
          locale?: string | null;
          metadata?: Json;
          timezone?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      telegram_links: {
        Row: {
          created_at: string;
          first_name: string | null;
          id: string;
          last_name: string | null;
          link_code_expires_at: string | null;
          link_code_hash: string | null;
          linked_at: string | null;
          metadata: Json;
          revoked_at: string | null;
          telegram_chat_id: number | null;
          telegram_user_id: number | null;
          updated_at: string;
          user_id: string;
          username: string | null;
        };
        Insert: {
          created_at?: string;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          link_code_expires_at?: string | null;
          link_code_hash?: string | null;
          linked_at?: string | null;
          metadata?: Json;
          revoked_at?: string | null;
          telegram_chat_id?: number | null;
          telegram_user_id?: number | null;
          updated_at?: string;
          user_id: string;
          username?: string | null;
        };
        Update: {
          created_at?: string;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          link_code_expires_at?: string | null;
          link_code_hash?: string | null;
          linked_at?: string | null;
          metadata?: Json;
          revoked_at?: string | null;
          telegram_chat_id?: number | null;
          telegram_user_id?: number | null;
          updated_at?: string;
          user_id?: string;
          username?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "telegram_links_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      transactions: {
        Row: {
          amount: number;
          authorized_date: string | null;
          authorized_datetime: string | null;
          category: string[];
          created_at: string;
          date: string;
          datetime: string | null;
          id: string;
          iso_currency_code: string | null;
          location: Json;
          merchant_name: string | null;
          metadata: Json;
          name: string;
          payment_channel: string | null;
          pending: boolean;
          personal_finance_category: Json;
          plaid_account_id: string;
          plaid_item_id: string;
          plaid_transaction_id: string;
          removed_at: string | null;
          unofficial_currency_code: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          authorized_date?: string | null;
          authorized_datetime?: string | null;
          category?: string[];
          created_at?: string;
          date: string;
          datetime?: string | null;
          id?: string;
          iso_currency_code?: string | null;
          location?: Json;
          merchant_name?: string | null;
          metadata?: Json;
          name: string;
          payment_channel?: string | null;
          pending?: boolean;
          personal_finance_category?: Json;
          plaid_account_id: string;
          plaid_item_id: string;
          plaid_transaction_id: string;
          removed_at?: string | null;
          unofficial_currency_code?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          authorized_date?: string | null;
          authorized_datetime?: string | null;
          category?: string[];
          created_at?: string;
          date?: string;
          datetime?: string | null;
          id?: string;
          iso_currency_code?: string | null;
          location?: Json;
          merchant_name?: string | null;
          metadata?: Json;
          name?: string;
          payment_channel?: string | null;
          pending?: boolean;
          personal_finance_category?: Json;
          plaid_account_id?: string;
          plaid_item_id?: string;
          plaid_transaction_id?: string;
          removed_at?: string | null;
          unofficial_currency_code?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "transactions_account_user_fk";
            columns: ["plaid_account_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "plaid_accounts";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "transactions_item_user_fk";
            columns: ["plaid_item_id", "user_id"];
            isOneToOne: false;
            referencedRelation: "plaid_items";
            referencedColumns: ["id", "user_id"];
          },
          {
            foreignKeyName: "transactions_plaid_account_id_fkey";
            columns: ["plaid_account_id"];
            isOneToOne: false;
            referencedRelation: "plaid_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_plaid_item_id_fkey";
            columns: ["plaid_item_id"];
            isOneToOne: false;
            referencedRelation: "plaid_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "transactions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      wallet_installations: {
        Row: {
          demo_secret_hash: string | null;
          created_at: string;
          enabled: boolean;
          id: string;
          last_event_at: string | null;
          secret_hash: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          demo_secret_hash?: string | null;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          last_event_at?: string | null;
          secret_hash: string;
          updated_at?: string;
          user_id: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["wallet_installations"]["Insert"]
        >;
        Relationships: [];
      };
      wallet_events: {
        Row: {
          amount: number;
          card_label: string | null;
          currency: string | null;
          device_locked: boolean | null;
          city: string | null;
          country: string | null;
          event_key: string;
          id: string;
          installation_id: string;
          geocode_provider: string | null;
          geocoded_at: string | null;
          latitude: number | null;
          longitude: number | null;
          matched_transaction_id: string | null;
          matched_at: string | null;
          match_confidence: string | null;
          match_reasons: Json;
          match_score: number | null;
          match_status: string;
          merchant: string | null;
          neighborhood: string | null;
          metadata: Json;
          network_ip: string | null;
          network_ssid: string | null;
          occurred_at: string;
          place_label: string | null;
          postal_code: string | null;
          received_at: string;
          shortcut_version: number | null;
          region: string | null;
          user_id: string;
        };
        Insert: {
          amount: number;
          card_label?: string | null;
          currency?: string | null;
          device_locked?: boolean | null;
          city?: string | null;
          country?: string | null;
          event_key: string;
          id?: string;
          installation_id: string;
          geocode_provider?: string | null;
          geocoded_at?: string | null;
          latitude?: number | null;
          longitude?: number | null;
          matched_transaction_id?: string | null;
          matched_at?: string | null;
          match_confidence?: string | null;
          match_reasons?: Json;
          match_score?: number | null;
          match_status?: string;
          merchant?: string | null;
          neighborhood?: string | null;
          metadata?: Json;
          network_ip?: string | null;
          network_ssid?: string | null;
          occurred_at: string;
          place_label?: string | null;
          postal_code?: string | null;
          received_at?: string;
          shortcut_version?: number | null;
          region?: string | null;
          user_id: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["wallet_events"]["Insert"]
        >;
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      query_purchases_private: {
        Args: { p_query: Json; p_user_id: string };
        Returns: Json;
      };
      transaction_history_coverage: {
        Args: { p_query: Json; p_user_id: string };
        Returns: Json;
      };
      acquire_plaid_sync_lock: {
        Args: {
          p_item_id: string;
          p_lock_expires_at: string;
          p_lock_token: string;
        };
        Returns: {
          id: string;
          plaid_item_id: string;
          sync_cursor: string | null;
          user_id: string;
        }[];
      };
      claim_telegram_link: {
        Args: {
          p_code_hash: string;
          p_first_name: string | null;
          p_last_name: string | null;
          p_metadata: Json;
          p_now: string;
          p_telegram_chat_id: number;
          p_telegram_user_id: number | null;
          p_username: string | null;
        };
        Returns: {
          id: string;
          user_id: string;
        }[];
      };
      claim_proactive_investigation_batch: {
        Args: {
          p_batch_id: string;
          p_lease_expires_at: string;
          p_lease_token: string;
        };
        Returns: Database["public"]["Tables"]["proactive_investigation_batches"]["Row"][];
      };
      query_transactions_private: {
        Args: {
          p_query: Json;
          p_user_id: string;
        };
        Returns: Json;
      };
      query_transaction_cash_flow_private: {
        Args: {
          p_query: Json;
          p_user_id: string;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
