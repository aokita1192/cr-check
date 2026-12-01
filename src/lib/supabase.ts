import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

export const supabase = createClient(supabaseUrl, supabaseAnonKey)

export type Project = {
  id: string
  video_url: string
  media_type: 'video' | 'image' | 'article'
  title: string | null
  created_at: string
}

export type Comment = {
  id: string
  project_id: string
  time_sec: number
  content: string
  author_email: string | null
  created_at: string
}
