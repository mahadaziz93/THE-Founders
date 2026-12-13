export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRoleEnum =
  | "founder"
  | "co_founder"
  | "investor"
  | "operator"
  | "advisor"
  | "builder";

export type VisibilityEnum = "public" | "connections_only" | "private";

export type DmPolicyEnum = "everyone" | "connections_only" | "no_one";

export type SystemRoleEnum = "user" | "moderator" | "admin";

export type EmploymentTypeEnum =
  | "founder"
  | "full_time"
  | "part_time"
  | "contract"
  | "advisor"
  | "investor"
  | "internship";

export type ConnectionStatusEnum =
  | "pending"
  | "accepted"
  | "declined"
  | "withdrawn";

export type NotificationTypeEnum =
  | "follow"
  | "connection_request"
  | "connection_accepted"
  | "skill_endorsement"
  | "post_like"
  | "post_comment"
  | "comment_reply"
  | "new_message"
  | "pitch_interest"
  | "pitch_access_request"
  | "pitch_access_granted"
  | "system";

export type ConversationTypeEnum = "direct";

export type StartupStageEnum =
  | "idea"
  | "mvp"
  | "pre_seed"
  | "seed"
  | "series_a"
  | "series_b_plus"
  | "bootstrapped"
  | "profitable";

export type PitchVisibilityEnum = "public" | "private";

export type PitchDeckAccessEnum = "open" | "request_only";

export type PitchStatusEnum =
  | "draft"
  | "active"
  | "paused"
  | "funded"
  | "archived";

export type PitchAccessStatusEnum =
  | "pending"
  | "approved"
  | "declined"
  | "revoked";

export type PitchInterestTypeEnum =
  | "investor"
  | "co_founder"
  | "advisor"
  | "partner"
  | "customer"
  | "general";

export type PitchInterestStatusEnum =
  | "new"
  | "reviewed"
  | "replied"
  | "archived";

export type PostCategoryEnum =
  | "build_in_public"
  | "product_launch"
  | "fundraising"
  | "hiring"
  | "lessons_learned"
  | "industry_insight"
  | "question"
  | "general";

export type PostVisibilityEnum =
  | "public"
  | "followers"
  | "connections"
  | "private";

export type ReportTargetTypeEnum = "post" | "comment";

export type ReportReasonEnum =
  | "spam"
  | "harassment"
  | "misinformation"
  | "inappropriate_content"
  | "impersonation"
  | "intellectual_property"
  | "other";

export type ReportStatusEnum = "open" | "reviewing" | "resolved" | "dismissed";

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "12";
  };
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          username: string;
          full_name: string;
          headline: string | null;
          bio: string | null;
          avatar_path: string | null;
          cover_path: string | null;
          location: string | null;
          website_url: string | null;
          linkedin_url: string | null;
          github_url: string | null;
          x_url: string | null;
          primary_role: UserRoleEnum;
          open_to: string[];
          industries: string[];
          account_visibility: VisibilityEnum;
          dm_policy: DmPolicyEnum;
          search_indexable: boolean;
          is_verified: boolean;
          verification_tier: string | null;
          system_role: SystemRoleEnum;
          followers_count: number;
          following_count: number;
          connections_count: number;
          onboarding_completed: boolean;
          suspended_until: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          username: string;
          full_name?: string;
          headline?: string | null;
          bio?: string | null;
          avatar_path?: string | null;
          cover_path?: string | null;
          location?: string | null;
          website_url?: string | null;
          linkedin_url?: string | null;
          github_url?: string | null;
          x_url?: string | null;
          primary_role?: UserRoleEnum;
          open_to?: string[];
          industries?: string[];
          account_visibility?: VisibilityEnum;
          dm_policy?: DmPolicyEnum;
          search_indexable?: boolean;
          onboarding_completed?: boolean;
        };
        Update: {
          username?: string;
          full_name?: string;
          headline?: string | null;
          bio?: string | null;
          avatar_path?: string | null;
          cover_path?: string | null;
          location?: string | null;
          website_url?: string | null;
          linkedin_url?: string | null;
          github_url?: string | null;
          x_url?: string | null;
          primary_role?: UserRoleEnum;
          open_to?: string[];
          industries?: string[];
          account_visibility?: VisibilityEnum;
          dm_policy?: DmPolicyEnum;
          search_indexable?: boolean;
          onboarding_completed?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      profile_experiences: {
        Row: {
          id: string;
          user_id: string;
          company_name: string;
          title: string;
          employment_type: EmploymentTypeEnum;
          location: string | null;
          start_date: string;
          end_date: string | null;
          is_current: boolean;
          description: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          company_name: string;
          title: string;
          employment_type?: EmploymentTypeEnum;
          location?: string | null;
          start_date: string;
          end_date?: string | null;
          is_current?: boolean;
          description?: string | null;
        };
        Update: {
          company_name?: string;
          title?: string;
          employment_type?: EmploymentTypeEnum;
          location?: string | null;
          start_date?: string;
          end_date?: string | null;
          is_current?: boolean;
          description?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profile_experiences_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profile_education: {
        Row: {
          id: string;
          user_id: string;
          institution: string;
          degree: string | null;
          field_of_study: string | null;
          start_year: number | null;
          end_year: number | null;
          description: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          institution: string;
          degree?: string | null;
          field_of_study?: string | null;
          start_year?: number | null;
          end_year?: number | null;
          description?: string | null;
        };
        Update: {
          institution?: string;
          degree?: string | null;
          field_of_study?: string | null;
          start_year?: number | null;
          end_year?: number | null;
          description?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profile_education_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      skills: {
        Row: {
          id: string;
          slug: string;
          name: string;
          category: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          category?: string | null;
        };
        Update: {
          slug?: string;
          name?: string;
          category?: string | null;
        };
        Relationships: [];
      };
      profile_skills: {
        Row: {
          id: string;
          user_id: string;
          skill_id: string;
          endorsements_count: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          skill_id: string;
        };
        Update: {
          skill_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "profile_skills_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "profile_skills_skill_id_fkey";
            columns: ["skill_id"];
            isOneToOne: false;
            referencedRelation: "skills";
            referencedColumns: ["id"];
          },
        ];
      };
      skill_endorsements: {
        Row: {
          profile_skill_id: string;
          endorser_id: string;
          created_at: string;
        };
        Insert: {
          profile_skill_id: string;
          endorser_id: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "skill_endorsements_profile_skill_id_fkey";
            columns: ["profile_skill_id"];
            isOneToOne: false;
            referencedRelation: "profile_skills";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "skill_endorsements_endorser_id_fkey";
            columns: ["endorser_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      user_blocks: {
        Row: {
          blocker_id: string;
          blocked_id: string;
          reason: string | null;
          created_at: string;
        };
        Insert: {
          blocker_id: string;
          blocked_id: string;
          reason?: string | null;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocker_id_fkey";
            columns: ["blocker_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_blocks_blocked_id_fkey";
            columns: ["blocked_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      follows: {
        Row: {
          follower_id: string;
          following_id: string;
          created_at: string;
        };
        Insert: {
          follower_id: string;
          following_id: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "follows_follower_id_fkey";
            columns: ["follower_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "follows_following_id_fkey";
            columns: ["following_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      connections: {
        Row: {
          id: string;
          requester_id: string;
          addressee_id: string;
          status: ConnectionStatusEnum;
          intro_note: string | null;
          responded_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          requester_id: string;
          addressee_id: string;
          status?: ConnectionStatusEnum;
          intro_note?: string | null;
        };
        Update: {
          status?: ConnectionStatusEnum;
          intro_note?: string | null;
          responded_at?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "connections_requester_id_fkey";
            columns: ["requester_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "connections_addressee_id_fkey";
            columns: ["addressee_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          id: string;
          recipient_id: string;
          actor_id: string | null;
          type: NotificationTypeEnum;
          entity_type: string | null;
          entity_id: string | null;
          title: string;
          body: string | null;
          action_url: string | null;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          recipient_id: string;
          actor_id?: string | null;
          type: NotificationTypeEnum;
          entity_type?: string | null;
          entity_id?: string | null;
          title: string;
          body?: string | null;
          action_url?: string | null;
          read_at?: string | null;
        };
        Update: {
          read_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey";
            columns: ["recipient_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notifications_actor_id_fkey";
            columns: ["actor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_logs: {
        Row: {
          id: string;
          actor_id: string | null;
          action: string;
          resource_type: string;
          resource_id: string | null;
          ip_hash: string | null;
          metadata: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          actor_id?: string | null;
          action: string;
          resource_type: string;
          resource_id?: string | null;
          ip_hash?: string | null;
          metadata?: Json;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      posts: {
        Row: {
          id: string;
          author_id: string;
          body: string;
          category: PostCategoryEnum;
          visibility: PostVisibilityEnum;
          has_media: boolean;
          likes_count: number;
          comments_count: number;
          saves_count: number;
          is_hidden: boolean;
          edited_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          author_id: string;
          body?: string;
          category?: PostCategoryEnum;
          visibility?: PostVisibilityEnum;
          has_media?: boolean;
          is_hidden?: boolean;
        };
        Update: {
          body?: string;
          category?: PostCategoryEnum;
          visibility?: PostVisibilityEnum;
          is_hidden?: boolean;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "posts_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      post_media: {
        Row: {
          id: string;
          post_id: string;
          uploader_id: string;
          storage_bucket: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          width: number | null;
          height: number | null;
          alt_text: string | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          uploader_id: string;
          storage_bucket?: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          width?: number | null;
          height?: number | null;
          alt_text?: string | null;
          sort_order?: number;
        };
        Update: {
          alt_text?: string | null;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "post_media_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_media_uploader_id_fkey";
            columns: ["uploader_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      post_likes: {
        Row: {
          post_id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          post_id: string;
          user_id: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "post_likes_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_likes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      post_comments: {
        Row: {
          id: string;
          post_id: string;
          author_id: string;
          parent_comment_id: string | null;
          body: string;
          edited_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          post_id: string;
          author_id: string;
          parent_comment_id?: string | null;
          body: string;
        };
        Update: {
          body?: string;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "post_comments_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_comments_author_id_fkey";
            columns: ["author_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "post_comments_parent_comment_id_fkey";
            columns: ["parent_comment_id"];
            isOneToOne: false;
            referencedRelation: "post_comments";
            referencedColumns: ["id"];
          },
        ];
      };
      saved_posts: {
        Row: {
          user_id: string;
          post_id: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          post_id: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "saved_posts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "saved_posts_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
        ];
      };
      content_reports: {
        Row: {
          id: string;
          reporter_id: string;
          target_type: ReportTargetTypeEnum;
          post_id: string | null;
          comment_id: string | null;
          reason: ReportReasonEnum;
          details: string | null;
          status: ReportStatusEnum;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          reporter_id: string;
          target_type: ReportTargetTypeEnum;
          post_id?: string | null;
          comment_id?: string | null;
          reason: ReportReasonEnum;
          details?: string | null;
          status?: ReportStatusEnum;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "content_reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "content_reports_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "content_reports_comment_id_fkey";
            columns: ["comment_id"];
            isOneToOne: false;
            referencedRelation: "post_comments";
            referencedColumns: ["id"];
          },
        ];
      };
      conversations: {
        Row: {
          id: string;
          type: ConversationTypeEnum;
          direct_user_low: string;
          direct_user_high: string;
          created_by: string | null;
          last_message_id: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          last_message_sender_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "conversations_direct_user_low_fkey";
            columns: ["direct_user_low"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_direct_user_high_fkey";
            columns: ["direct_user_high"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_created_by_fkey";
            columns: ["created_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_last_message_sender_id_fkey";
            columns: ["last_message_sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      conversation_participants: {
        Row: {
          conversation_id: string;
          user_id: string;
          unread_count: number;
          muted_until: string | null;
          archived_at: string | null;
          joined_at: string;
        };
        Insert: Record<string, never>;
        Update: {
          muted_until?: string | null;
          archived_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversation_participants_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      conversation_read_receipts: {
        Row: {
          conversation_id: string;
          user_id: string;
          last_read_at: string | null;
          last_read_message_id: string | null;
          updated_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "conversation_read_receipts_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversation_read_receipts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          sender_id: string;
          body: string;
          has_attachment: boolean;
          pitch_id: string | null;
          edited_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          conversation_id: string;
          sender_id: string;
          body?: string;
          has_attachment?: boolean;
          pitch_id?: string | null;
        };
        Update: {
          body?: string;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_pitch_id_fkey";
            columns: ["pitch_id"];
            isOneToOne: false;
            referencedRelation: "pitches";
            referencedColumns: ["id"];
          },
        ];
      };
      message_attachments: {
        Row: {
          id: string;
          message_id: string;
          conversation_id: string;
          uploader_id: string;
          storage_bucket: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          width: number | null;
          height: number | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          message_id: string;
          conversation_id: string;
          uploader_id: string;
          storage_bucket?: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          width?: number | null;
          height?: number | null;
          sort_order?: number;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: "message_attachments_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_attachments_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "message_attachments_uploader_id_fkey";
            columns: ["uploader_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pitches: {
        Row: {
          id: string;
          founder_id: string;
          startup_name: string;
          tagline: string;
          description: string;
          industry: string;
          stage: StartupStageEnum;
          location: string | null;
          website_url: string | null;
          funding_seeking: boolean;
          funding_amount_min_usd: number | null;
          funding_amount_max_usd: number | null;
          funding_currency: string;
          funding_round_label: string | null;
          use_of_funds: string | null;
          traction_summary: string | null;
          visibility: PitchVisibilityEnum;
          deck_access_mode: PitchDeckAccessEnum;
          status: PitchStatusEnum;
          interests_count: number;
          documents_count: number;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          founder_id: string;
          startup_name: string;
          tagline: string;
          description: string;
          industry: string;
          stage?: StartupStageEnum;
          location?: string | null;
          website_url?: string | null;
          funding_seeking?: boolean;
          funding_amount_min_usd?: number | null;
          funding_amount_max_usd?: number | null;
          funding_currency?: string;
          funding_round_label?: string | null;
          use_of_funds?: string | null;
          traction_summary?: string | null;
          visibility?: PitchVisibilityEnum;
          deck_access_mode?: PitchDeckAccessEnum;
          status?: PitchStatusEnum;
        };
        Update: {
          startup_name?: string;
          tagline?: string;
          description?: string;
          industry?: string;
          stage?: StartupStageEnum;
          location?: string | null;
          website_url?: string | null;
          funding_seeking?: boolean;
          funding_amount_min_usd?: number | null;
          funding_amount_max_usd?: number | null;
          funding_currency?: string;
          funding_round_label?: string | null;
          use_of_funds?: string | null;
          traction_summary?: string | null;
          visibility?: PitchVisibilityEnum;
          deck_access_mode?: PitchDeckAccessEnum;
          status?: PitchStatusEnum;
          deleted_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "pitches_founder_id_fkey";
            columns: ["founder_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pitch_documents: {
        Row: {
          id: string;
          pitch_id: string;
          uploader_id: string;
          title: string;
          file_name: string;
          storage_bucket: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          pitch_id: string;
          uploader_id: string;
          title: string;
          file_name: string;
          storage_bucket?: string;
          storage_path: string;
          mime_type: string;
          byte_size: number;
          sort_order?: number;
        };
        Update: {
          title?: string;
          sort_order?: number;
        };
        Relationships: [
          {
            foreignKeyName: "pitch_documents_pitch_id_fkey";
            columns: ["pitch_id"];
            isOneToOne: false;
            referencedRelation: "pitches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pitch_documents_uploader_id_fkey";
            columns: ["uploader_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pitch_access_grants: {
        Row: {
          id: string;
          pitch_id: string;
          grantee_id: string;
          status: PitchAccessStatusEnum;
          request_note: string | null;
          granted_by: string | null;
          responded_at: string | null;
          expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          pitch_id: string;
          grantee_id: string;
          status?: PitchAccessStatusEnum;
          request_note?: string | null;
          expires_at?: string | null;
        };
        Update: {
          status?: PitchAccessStatusEnum;
          expires_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "pitch_access_grants_pitch_id_fkey";
            columns: ["pitch_id"];
            isOneToOne: false;
            referencedRelation: "pitches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pitch_access_grants_grantee_id_fkey";
            columns: ["grantee_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pitch_access_grants_granted_by_fkey";
            columns: ["granted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      pitch_interests: {
        Row: {
          id: string;
          pitch_id: string;
          interested_user_id: string;
          interest_type: PitchInterestTypeEnum;
          message: string;
          status: PitchInterestStatusEnum;
          conversation_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          pitch_id: string;
          interested_user_id: string;
          interest_type?: PitchInterestTypeEnum;
          message: string;
          conversation_id?: string | null;
        };
        Update: {
          interest_type?: PitchInterestTypeEnum;
          message?: string;
          status?: PitchInterestStatusEnum;
          conversation_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "pitch_interests_pitch_id_fkey";
            columns: ["pitch_id"];
            isOneToOne: false;
            referencedRelation: "pitches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pitch_interests_interested_user_id_fkey";
            columns: ["interested_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "pitch_interests_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      is_username_available: {
        Args: { candidate: string };
        Returns: boolean;
      };
      get_my_blocked_accounts: {
        Args: Record<string, never>;
        Returns: Array<{
          blocked_id: string;
          username: string;
          full_name: string;
          reason: string | null;
          created_at: string;
        }>;
      };
      get_suggested_founders: {
        Args: { p_limit?: number; p_offset?: number };
        Returns: Array<{
          id: string;
          username: string;
          full_name: string;
          headline: string | null;
          avatar_path: string | null;
          primary_role: UserRoleEnum;
          location: string | null;
          is_verified: boolean;
          industries: string[];
          followers_count: number;
          connections_count: number;
          is_followed_by: boolean;
        }>;
      };
      get_visible_comment_counts: {
        Args: {
          p_post_ids: string[];
        };
        Returns: Array<{
          post_id: string;
          visible_comments_count: number;
        }>;
      };
      get_personalized_feed: {
        Args: {
          p_mode?: string;
          p_category?: PostCategoryEnum | null;
          p_cursor_created_at?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
        };
        Returns: Array<{
          id: string;
          author_id: string;
          body: string;
          category: PostCategoryEnum;
          visibility: PostVisibilityEnum;
          has_media: boolean;
          likes_count: number;
          comments_count: number;
          saves_count: number;
          is_hidden: boolean;
          edited_at: string | null;
          created_at: string;
          updated_at: string;
        }>;
      };
      update_post_with_media: {
        Args: {
          p_post_id: string;
          p_body: string;
          p_category: PostCategoryEnum;
          p_visibility: PostVisibilityEnum;
          p_removed_media_ids?: string[];
          p_added_media?: Json;
        };
        Returns: Array<{
          removed_storage_paths: string[];
        }>;
      };
      get_or_create_direct_conversation: {
        Args: {
          p_target_user_id: string;
        };
        Returns: string;
      };
      mark_conversation_read: {
        Args: {
          p_conversation_id: string;
        };
        Returns: number;
      };
      get_unread_messages_count: {
        Args: Record<string, never>;
        Returns: number;
      };
      can_send_in_conversation: {
        Args: {
          p_conversation_id: string;
        };
        Returns: boolean;
      };
      send_message_with_attachments: {
        Args: {
          p_conversation_id: string;
          p_body?: string;
          p_pitch_id?: string | null;
          p_attachments?: Json;
        };
        Returns: Array<{
          id: string;
          conversation_id: string;
          sender_id: string;
          body: string;
          has_attachment: boolean;
          pitch_id: string | null;
          edited_at: string | null;
          deleted_at: string | null;
          created_at: string;
          updated_at: string;
        }>;
      };
      get_my_conversations: {
        Args: {
          p_cursor_at?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
        };
        Returns: Array<{
          conversation_id: string;
          partner_id: string;
          last_message_id: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          last_message_sender_id: string | null;
          my_unread_count: number;
          my_last_read_at: string | null;
          my_muted_until: string | null;
          partner_last_read_at: string | null;
          partner_last_read_message_id: string | null;
          sort_at: string;
          created_at: string;
        }>;
      };
      get_discoverable_pitches: {
        Args: {
          p_search?: string | null;
          p_stage?: StartupStageEnum | null;
          p_industry?: string | null;
          p_funding_seeking?: boolean | null;
          p_cursor_created_at?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
        };
        Returns: Array<{
          id: string;
          founder_id: string;
          startup_name: string;
          tagline: string;
          description: string;
          industry: string;
          stage: StartupStageEnum;
          location: string | null;
          website_url: string | null;
          funding_seeking: boolean;
          funding_amount_min_usd: number | null;
          funding_amount_max_usd: number | null;
          funding_currency: string;
          funding_round_label: string | null;
          visibility: PitchVisibilityEnum;
          deck_access_mode: PitchDeckAccessEnum;
          status: PitchStatusEnum;
          interests_count: number;
          documents_count: number;
          created_at: string;
          updated_at: string;
        }>;
      };
      log_pitch_document_access: {
        Args: {
          p_document_id: string;
        };
        Returns: boolean;
      };
    };
    Enums: {
      user_role_enum: UserRoleEnum;
      visibility_enum: VisibilityEnum;
      dm_policy_enum: DmPolicyEnum;
      system_role_enum: SystemRoleEnum;
      employment_type_enum: EmploymentTypeEnum;
      connection_status_enum: ConnectionStatusEnum;
      notification_type_enum: NotificationTypeEnum;
      post_category_enum: PostCategoryEnum;
      post_visibility_enum: PostVisibilityEnum;
      report_target_type_enum: ReportTargetTypeEnum;
      report_reason_enum: ReportReasonEnum;
      report_status_enum: ReportStatusEnum;
      conversation_type_enum: ConversationTypeEnum;
      startup_stage_enum: StartupStageEnum;
      pitch_visibility_enum: PitchVisibilityEnum;
      pitch_deck_access_enum: PitchDeckAccessEnum;
      pitch_status_enum: PitchStatusEnum;
      pitch_access_status_enum: PitchAccessStatusEnum;
      pitch_interest_type_enum: PitchInterestTypeEnum;
      pitch_interest_status_enum: PitchInterestStatusEnum;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type ProfileExperience =
  Database["public"]["Tables"]["profile_experiences"]["Row"];
export type ProfileEducation =
  Database["public"]["Tables"]["profile_education"]["Row"];
export type Skill = Database["public"]["Tables"]["skills"]["Row"];
export type ProfileSkillWithDetail =
  Database["public"]["Tables"]["profile_skills"]["Row"] & {
    skill: Skill;
  };
export type FollowRow = Database["public"]["Tables"]["follows"]["Row"];
export type ConnectionRow = Database["public"]["Tables"]["connections"]["Row"];
export type NotificationRow =
  Database["public"]["Tables"]["notifications"]["Row"];
export type PostRow = Database["public"]["Tables"]["posts"]["Row"];
export type PostMediaRow = Database["public"]["Tables"]["post_media"]["Row"];
export type PostCommentRow =
  Database["public"]["Tables"]["post_comments"]["Row"];
export type SavedPostRow = Database["public"]["Tables"]["saved_posts"]["Row"];
export type ContentReportRow =
  Database["public"]["Tables"]["content_reports"]["Row"];
export type ConversationRow =
  Database["public"]["Tables"]["conversations"]["Row"];
export type ConversationParticipantRow =
  Database["public"]["Tables"]["conversation_participants"]["Row"];
export type ConversationReadReceiptRow =
  Database["public"]["Tables"]["conversation_read_receipts"]["Row"];
export type MessageRow = Database["public"]["Tables"]["messages"]["Row"];
export type MessageAttachmentRow =
  Database["public"]["Tables"]["message_attachments"]["Row"];
export type PitchRow = Database["public"]["Tables"]["pitches"]["Row"];
export type PitchDocumentRow =
  Database["public"]["Tables"]["pitch_documents"]["Row"];
export type PitchAccessGrantRow =
  Database["public"]["Tables"]["pitch_access_grants"]["Row"];
export type PitchInterestRow =
  Database["public"]["Tables"]["pitch_interests"]["Row"];
