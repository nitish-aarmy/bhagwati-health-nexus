export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      appointments: {
        Row: {
          created_at: string;
          created_by: string | null;
          department: string | null;
          diagnosis: string | null;
          doctor_id: string | null;
          doctor_name: string | null;
          id: string;
          notes: string | null;
          patient_id: string;
          prescription: string | null;
          reason: string | null;
          scheduled_at: string;
          status: Database["public"]["Enums"]["appointment_status"];
          token_number: number | null;
          updated_at: string;
          visit_type: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          department?: string | null;
          diagnosis?: string | null;
          doctor_id?: string | null;
          doctor_name?: string | null;
          id?: string;
          notes?: string | null;
          patient_id: string;
          prescription?: string | null;
          reason?: string | null;
          scheduled_at?: string;
          status?: Database["public"]["Enums"]["appointment_status"];
          token_number?: number | null;
          updated_at?: string;
          visit_type?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          department?: string | null;
          diagnosis?: string | null;
          doctor_id?: string | null;
          doctor_name?: string | null;
          id?: string;
          notes?: string | null;
          patient_id?: string;
          prescription?: string | null;
          reason?: string | null;
          scheduled_at?: string;
          status?: Database["public"]["Enums"]["appointment_status"];
          token_number?: number | null;
          updated_at?: string;
          visit_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "appointments_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          action: string;
          actor_id: string | null;
          actor_name: string | null;
          created_at: string;
          entity: string;
          entity_id: string | null;
          id: number;
          ip_address: string | null;
          metadata: Json;
        };
        Insert: {
          action: string;
          actor_id?: string | null;
          actor_name?: string | null;
          created_at?: string;
          entity: string;
          entity_id?: string | null;
          id?: number;
          ip_address?: string | null;
          metadata?: Json;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          actor_name?: string | null;
          created_at?: string;
          entity?: string;
          entity_id?: string | null;
          id?: number;
          ip_address?: string | null;
          metadata?: Json;
        };
        Relationships: [];
      };
      call_logs: {
        Row: {
          created_at: string;
          direction: Database["public"]["Enums"]["call_direction"];
          duration_seconds: number;
          id: string;
          next_followup_date: string | null;
          notes: string | null;
          outcome: string | null;
          patient_id: string | null;
          phone: string;
          staff_id: string | null;
        };
        Insert: {
          created_at?: string;
          direction?: Database["public"]["Enums"]["call_direction"];
          duration_seconds?: number;
          id?: string;
          next_followup_date?: string | null;
          notes?: string | null;
          outcome?: string | null;
          patient_id?: string | null;
          phone: string;
          staff_id?: string | null;
        };
        Update: {
          created_at?: string;
          direction?: Database["public"]["Enums"]["call_direction"];
          duration_seconds?: number;
          id?: string;
          next_followup_date?: string | null;
          notes?: string | null;
          outcome?: string | null;
          patient_id?: string | null;
          phone?: string;
          staff_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "call_logs_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      enquiries: {
        Row: {
          city: string | null;
          created_at: string;
          department: string | null;
          email: string | null;
          full_name: string;
          handled_by: string | null;
          id: string;
          message: string | null;
          phone: string;
          preferred_date: string | null;
          source: string;
          staff_notes: string | null;
          status: Database["public"]["Enums"]["enquiry_status"];
          updated_at: string;
        };
        Insert: {
          city?: string | null;
          created_at?: string;
          department?: string | null;
          email?: string | null;
          full_name: string;
          handled_by?: string | null;
          id?: string;
          message?: string | null;
          phone: string;
          preferred_date?: string | null;
          source?: string;
          staff_notes?: string | null;
          status?: Database["public"]["Enums"]["enquiry_status"];
          updated_at?: string;
        };
        Update: {
          city?: string | null;
          created_at?: string;
          department?: string | null;
          email?: string | null;
          full_name?: string;
          handled_by?: string | null;
          id?: string;
          message?: string | null;
          phone?: string;
          preferred_date?: string | null;
          source?: string;
          staff_notes?: string | null;
          status?: Database["public"]["Enums"]["enquiry_status"];
          updated_at?: string;
        };
        Relationships: [];
      };
      follow_ups: {
        Row: {
          assigned_to: string | null;
          created_at: string;
          created_by: string | null;
          due_date: string;
          id: string;
          is_done: boolean;
          message: string | null;
          outcome: string | null;
          patient_id: string;
          type: Database["public"]["Enums"]["followup_type"];
          updated_at: string;
        };
        Insert: {
          assigned_to?: string | null;
          created_at?: string;
          created_by?: string | null;
          due_date?: string;
          id?: string;
          is_done?: boolean;
          message?: string | null;
          outcome?: string | null;
          patient_id: string;
          type?: Database["public"]["Enums"]["followup_type"];
          updated_at?: string;
        };
        Update: {
          assigned_to?: string | null;
          created_at?: string;
          created_by?: string | null;
          due_date?: string;
          id?: string;
          is_done?: boolean;
          message?: string | null;
          outcome?: string | null;
          patient_id?: string;
          type?: Database["public"]["Enums"]["followup_type"];
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "follow_ups_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      invoices: {
        Row: {
          created_at: string;
          created_by: string | null;
          discount: number;
          id: string;
          invoice_number: string;
          items: Json;
          notes: string | null;
          paid_amount: number;
          patient_id: string;
          payment_mode: string | null;
          status: Database["public"]["Enums"]["invoice_status"];
          subtotal: number;
          tax: number;
          total: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          discount?: number;
          id?: string;
          invoice_number?: string;
          items?: Json;
          notes?: string | null;
          paid_amount?: number;
          patient_id: string;
          payment_mode?: string | null;
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          tax?: number;
          total?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          discount?: number;
          id?: string;
          invoice_number?: string;
          items?: Json;
          notes?: string | null;
          paid_amount?: number;
          patient_id?: string;
          payment_mode?: string | null;
          status?: Database["public"]["Enums"]["invoice_status"];
          subtotal?: number;
          tax?: number;
          total?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invoices_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      lab_orders: {
        Row: {
          appointment_id: string | null;
          approved_at: string | null;
          approved_by: string | null;
          barcode: string | null;
          category: string;
          collected_at: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          is_abnormal: boolean;
          patient_id: string;
          price: number;
          report_url: string | null;
          result_summary: string | null;
          result_values: Json;
          status: Database["public"]["Enums"]["lab_status"];
          test_name: string;
          updated_at: string;
        };
        Insert: {
          appointment_id?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          barcode?: string | null;
          category?: string;
          collected_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_abnormal?: boolean;
          patient_id: string;
          price?: number;
          report_url?: string | null;
          result_summary?: string | null;
          result_values?: Json;
          status?: Database["public"]["Enums"]["lab_status"];
          test_name: string;
          updated_at?: string;
        };
        Update: {
          appointment_id?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          barcode?: string | null;
          category?: string;
          collected_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_abnormal?: boolean;
          patient_id?: string;
          price?: number;
          report_url?: string | null;
          result_summary?: string | null;
          result_values?: Json;
          status?: Database["public"]["Enums"]["lab_status"];
          test_name?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lab_orders_appointment_id_fkey";
            columns: ["appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "lab_orders_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      patients: {
        Row: {
          address: string | null;
          age: number | null;
          allergies: string | null;
          alt_phone: string | null;
          blood_group: string | null;
          chronic_conditions: string | null;
          city: string | null;
          created_at: string;
          created_by: string | null;
          date_of_birth: string | null;
          email: string | null;
          emergency_contact: string | null;
          full_name: string;
          gender: string;
          id: string;
          insurance_number: string | null;
          insurance_provider: string | null;
          lead_source: string | null;
          notes: string | null;
          phone: string;
          referring_doctor: string | null;
          uhid: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          address?: string | null;
          age?: number | null;
          allergies?: string | null;
          alt_phone?: string | null;
          blood_group?: string | null;
          chronic_conditions?: string | null;
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          email?: string | null;
          emergency_contact?: string | null;
          full_name: string;
          gender?: string;
          id?: string;
          insurance_number?: string | null;
          insurance_provider?: string | null;
          lead_source?: string | null;
          notes?: string | null;
          phone: string;
          referring_doctor?: string | null;
          uhid?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          address?: string | null;
          age?: number | null;
          allergies?: string | null;
          alt_phone?: string | null;
          blood_group?: string | null;
          chronic_conditions?: string | null;
          city?: string | null;
          created_at?: string;
          created_by?: string | null;
          date_of_birth?: string | null;
          email?: string | null;
          emergency_contact?: string | null;
          full_name?: string;
          gender?: string;
          id?: string;
          insurance_number?: string | null;
          insurance_provider?: string | null;
          lead_source?: string | null;
          notes?: string | null;
          phone?: string;
          referring_doctor?: string | null;
          uhid?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          department: string | null;
          designation: string | null;
          employee_code: string | null;
          full_name: string;
          id: string;
          is_active: boolean;
          phone: string | null;
          updated_at: string;
        };
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          department?: string | null;
          designation?: string | null;
          employee_code?: string | null;
          full_name?: string;
          id: string;
          is_active?: boolean;
          phone?: string | null;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          department?: string | null;
          designation?: string | null;
          employee_code?: string | null;
          full_name?: string;
          id?: string;
          is_active?: boolean;
          phone?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          created_at: string;
          id: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [];
      };
      ipd_admissions: {
        Row: {
          admission_status: string;
          admitted_at: string;
          appointment_id: string | null;
          attending_doctor: string | null;
          bed_number: string | null;
          created_at: string;
          created_by: string | null;
          discharged_at: string | null;
          doctor_notes: string | null;
          id: string;
          notes: string | null;
          nursing_notes: string | null;
          patient_id: string;
          updated_at: string;
          ward: string | null;
        };
        Insert: {
          admission_status?: string;
          admitted_at?: string;
          appointment_id?: string | null;
          attending_doctor?: string | null;
          bed_number?: string | null;
          created_at?: string;
          created_by?: string | null;
          discharged_at?: string | null;
          doctor_notes?: string | null;
          id?: string;
          notes?: string | null;
          nursing_notes?: string | null;
          patient_id: string;
          updated_at?: string;
          ward?: string | null;
        };
        Update: {
          admission_status?: string;
          admitted_at?: string;
          appointment_id?: string | null;
          attending_doctor?: string | null;
          bed_number?: string | null;
          created_at?: string;
          created_by?: string | null;
          discharged_at?: string | null;
          doctor_notes?: string | null;
          id?: string;
          notes?: string | null;
          nursing_notes?: string | null;
          patient_id?: string;
          updated_at?: string;
          ward?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ipd_admissions_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      payment_transactions: {
        Row: {
          amount: number;
          balance_after: number;
          created_at: string;
          created_by: string | null;
          id: string;
          invoice_id: string | null;
          notes: string | null;
          patient_id: string;
          payment_mode: string;
          transaction_type: string;
        };
        Insert: {
          amount?: number;
          balance_after?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invoice_id?: string | null;
          notes?: string | null;
          patient_id: string;
          payment_mode?: string;
          transaction_type?: string;
        };
        Update: {
          amount?: number;
          balance_after?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          invoice_id?: string | null;
          notes?: string | null;
          patient_id?: string;
          payment_mode?: string;
          transaction_type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payment_transactions_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      password_reset_otps: {
        Row: {
          attempts: number;
          created_at: string;
          expires_at: string;
          id: string;
          mobile: string;
          otp: string;
          used: boolean;
          user_id: string | null;
        };
        Insert: {
          attempts?: number;
          created_at?: string;
          expires_at: string;
          id?: string;
          mobile: string;
          otp: string;
          used?: boolean;
          user_id?: string | null;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          expires_at?: string;
          id?: string;
          mobile?: string;
          otp?: string;
          used?: boolean;
          user_id?: string | null;
        };
        Relationships: [];
      };
      pharmacy_dispenses: {
        Row: {
          appointment_id: string | null;
          batch_number: string;
          created_at: string;
          dispensed_at: string;
          dispensed_by: string | null;
          id: string;
          inventory_id: string;
          invoice_id: string | null;
          invoice_number: string | null;
          medicine_name: string;
          notes: string | null;
          patient_id: string;
          prescription_ref: string | null;
          quantity: number;
          total_amount: number;
          unit_price: number;
          updated_at: string;
        };
        Insert: {
          appointment_id?: string | null;
          batch_number: string;
          created_at?: string;
          dispensed_at?: string;
          dispensed_by?: string | null;
          id?: string;
          inventory_id: string;
          invoice_id?: string | null;
          invoice_number?: string | null;
          medicine_name: string;
          notes?: string | null;
          patient_id: string;
          prescription_ref?: string | null;
          quantity: number;
          total_amount?: number;
          unit_price?: number;
          updated_at?: string;
        };
        Update: {
          appointment_id?: string | null;
          batch_number?: string;
          created_at?: string;
          dispensed_at?: string;
          dispensed_by?: string | null;
          id?: string;
          inventory_id?: string;
          invoice_id?: string | null;
          invoice_number?: string | null;
          medicine_name?: string;
          notes?: string | null;
          patient_id?: string;
          prescription_ref?: string | null;
          quantity?: number;
          total_amount?: number;
          unit_price?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "pharmacy_dispenses_appointment_id_fkey";
            columns: ["appointment_id"];
            isOneToOne: false;
            referencedRelation: "appointments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pharmacy_dispenses_inventory_id_fkey";
            columns: ["inventory_id"];
            isOneToOne: false;
            referencedRelation: "pharmacy_inventory";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pharmacy_dispenses_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pharmacy_dispenses_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      pharmacy_inventory: {
        Row: {
          batch_number: string;
          category: string | null;
          created_at: string;
          created_by: string | null;
          expiry_date: string;
          generic_name: string | null;
          gst_percent: number;
          id: string;
          manufacturer: string | null;
          medicine_name: string;
          notes: string | null;
          reorder_level: number;
          stock_quantity: number;
          unit_price: number;
          updated_at: string;
        };
        Insert: {
          batch_number: string;
          category?: string | null;
          created_at?: string;
          created_by?: string | null;
          expiry_date: string;
          generic_name?: string | null;
          gst_percent?: number;
          id?: string;
          manufacturer?: string | null;
          medicine_name: string;
          notes?: string | null;
          reorder_level?: number;
          stock_quantity?: number;
          unit_price?: number;
          updated_at?: string;
        };
        Update: {
          batch_number?: string;
          category?: string | null;
          created_at?: string;
          created_by?: string | null;
          expiry_date?: string;
          generic_name?: string | null;
          gst_percent?: number;
          id?: string;
          manufacturer?: string | null;
          medicine_name?: string;
          notes?: string | null;
          reorder_level?: number;
          stock_quantity?: number;
          unit_price?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_summaries: {
        Row: {
          created_at: string;
          created_by: string | null;
          draft_snapshot: Json;
          id: string;
          patient_id: string | null;
          patient_name: string;
          status: string;
          summary_id: string;
          summary_mode: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          draft_snapshot?: Json;
          id?: string;
          patient_id?: string | null;
          patient_name: string;
          status?: string;
          summary_id: string;
          summary_mode?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          draft_snapshot?: Json;
          id?: string;
          patient_id?: string | null;
          patient_name?: string;
          status?: string;
          summary_id?: string;
          summary_mode?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      patient_consents: {
        Row: {
          captured_by: string | null;
          channel: string;
          created_at: string;
          granted_at: string;
          id: string;
          notice_version: string;
          patient_id: string;
          purpose: string;
          withdrawn_at: string | null;
          withdrawn_by: string | null;
        };
        Insert: {
          captured_by?: string | null;
          channel: string;
          created_at?: string;
          granted_at?: string;
          id?: string;
          notice_version: string;
          patient_id: string;
          purpose: string;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Update: {
          captured_by?: string | null;
          channel?: string;
          created_at?: string;
          granted_at?: string;
          id?: string;
          notice_version?: string;
          patient_id?: string;
          purpose?: string;
          withdrawn_at?: string | null;
          withdrawn_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "patient_consents_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      data_subject_requests: {
        Row: {
          details: string | null;
          id: string;
          patient_id: string;
          request_type: string;
          requested_at: string;
          requested_by: string | null;
          resolution_note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
          updated_at: string;
        };
        Insert: {
          details?: string | null;
          id?: string;
          patient_id: string;
          request_type: string;
          requested_at?: string;
          requested_by?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Update: {
          details?: string | null;
          id?: string;
          patient_id?: string;
          request_type?: string;
          requested_at?: string;
          requested_by?: string | null;
          resolution_note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_subject_requests_patient_id_fkey";
            columns: ["patient_id"];
            isOneToOne: false;
            referencedRelation: "patients";
            referencedColumns: ["id"];
          },
        ];
      };
      rx_templates: {
        Row: {
          advice: string;
          created_at: string;
          diagnosis: string;
          doctor_id: string | null;
          free_text: string;
          id: string;
          medicines: Json;
          name: string;
          scope: string;
          tests: Json;
          updated_at: string;
        };
        Insert: {
          advice?: string;
          created_at?: string;
          diagnosis?: string;
          doctor_id?: string | null;
          free_text?: string;
          id?: string;
          medicines?: Json;
          name: string;
          scope?: string;
          tests?: Json;
          updated_at?: string;
        };
        Update: {
          advice?: string;
          created_at?: string;
          diagnosis?: string;
          doctor_id?: string | null;
          free_text?: string;
          id?: string;
          medicines?: Json;
          name?: string;
          scope?: string;
          tests?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      rx_favourite_medicines: {
        Row: {
          created_at: string;
          doctor_id: string;
          dose: string;
          duration: string;
          food: string;
          frequency: string;
          id: string;
          name: string;
        };
        Insert: {
          created_at?: string;
          doctor_id?: string;
          dose?: string;
          duration?: string;
          food?: string;
          frequency?: string;
          id?: string;
          name: string;
        };
        Update: {
          created_at?: string;
          doctor_id?: string;
          dose?: string;
          duration?: string;
          food?: string;
          frequency?: string;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"];
          _user_id: string;
        };
        Returns: boolean;
      };
      is_admin: { Args: { _user_id: string }; Returns: boolean };
      is_staff: { Args: { _user_id: string }; Returns: boolean };
      normalize_in_mobile: { Args: { _raw: string }; Returns: string | null };
      can_link_patient_accounts: { Args: { _user_id: string }; Returns: boolean };
      staff_find_patient_accounts: {
        Args: { p_mobile: string };
        Returns: {
          user_id: string;
          full_name: string;
          login: string;
          created_at: string;
          account_active: boolean;
          phone_verified: boolean;
          linked_uhids: string[];
        }[];
      };
      staff_link_patient_account: {
        Args: { p_patient_id: string; p_user_id: string; p_identity_checked: boolean };
        Returns: string;
      };
      staff_unlink_patient_account: { Args: { p_patient_id: string }; Returns: undefined };
      claim_my_patient_record: { Args: { p_uhid?: string | null }; Returns: string };
      billing_create_invoice: {
        Args: {
          _patient_id: string;
          _items: Json;
          _discount?: number;
          _paid_amount?: number;
          _payment_mode?: string;
        };
        Returns: Json;
      };
      billing_settle_invoice: {
        Args: { _invoice_id: string };
        Returns: Json;
      };
      pharmacy_dispense: {
        Args: {
          _patient_id: string;
          _inventory_id: string;
          _quantity: number;
          _appointment_id?: string | null;
          _prescription_ref?: string | null;
          _discount?: number;
          _paid_amount?: number | null;
          _payment_mode?: string;
          _notes?: string | null;
        };
        Returns: Json;
      };
      resolve_data_subject_request: {
        Args: { _request_id: string; _status: string; _note: string };
        Returns: Json;
      };
    };
    Enums: {
      app_role:
        | "super_admin"
        | "owner"
        | "admin"
        | "receptionist"
        | "doctor"
        | "pathologist"
        | "lab_technician"
        | "radiologist"
        | "nurse"
        | "pharmacist"
        | "billing"
        | "accountant"
        | "telecaller"
        | "marketing"
        | "followup"
        | "patient";
      appointment_status:
        "scheduled" | "checked_in" | "in_consultation" | "completed" | "cancelled" | "no_show";
      call_direction: "outgoing" | "incoming" | "missed";
      enquiry_status: "new" | "contacted" | "converted" | "closed";
      followup_type:
        | "medicine"
        | "appointment"
        | "lab"
        | "payment"
        | "revisit"
        | "vaccination"
        | "birthday"
        | "campaign"
        | "custom";
      invoice_status: "draft" | "unpaid" | "partial" | "paid" | "refunded" | "cancelled";
      lab_status:
        "ordered" | "sample_collected" | "processing" | "completed" | "approved" | "cancelled";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "super_admin",
        "owner",
        "admin",
        "receptionist",
        "doctor",
        "pathologist",
        "lab_technician",
        "radiologist",
        "nurse",
        "pharmacist",
        "billing",
        "accountant",
        "telecaller",
        "marketing",
        "followup",
        "patient",
      ],
      appointment_status: [
        "scheduled",
        "checked_in",
        "in_consultation",
        "completed",
        "cancelled",
        "no_show",
      ],
      call_direction: ["outgoing", "incoming", "missed"],
      enquiry_status: ["new", "contacted", "converted", "closed"],
      followup_type: [
        "medicine",
        "appointment",
        "lab",
        "payment",
        "revisit",
        "vaccination",
        "birthday",
        "campaign",
        "custom",
      ],
      invoice_status: ["draft", "unpaid", "partial", "paid", "refunded", "cancelled"],
      lab_status: [
        "ordered",
        "sample_collected",
        "processing",
        "completed",
        "approved",
        "cancelled",
      ],
    },
  },
} as const;
