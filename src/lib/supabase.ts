import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Null in guest mode (env not configured). The app must fully work then. */
export const supabase: SupabaseClient | null =
  url && anon && !url.includes("YOUR_PROJECT") ? createClient(url, anon) : null;

export const supabaseConfigured = supabase !== null;
export const BUCKET = "project-files";

export interface SavedProject {
  id: string;
  user_id: string;
  name: string;
  settings: Record<string, unknown>;
  source_path: string | null;
  svg_path: string | null;
  eps_path: string | null;
  created_at: string;
}

export async function uploadFile(user: User, projectId: string, fileName: string, body: Blob | string, contentType: string) {
  if (!supabase) throw new Error("Supabase is not configured");
  const path = `${user.id}/${projectId}/${fileName}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, {
    contentType,
    upsert: true,
  });
  if (error) throw error;
  return path;
}

export async function saveProject(args: {
  user: User;
  id: string;
  name: string;
  settings: Record<string, unknown>;
  source?: { blob: Blob; ext: string };
  svg: string;
  eps: string;
}): Promise<SavedProject> {
  if (!supabase) throw new Error("Supabase is not configured");
  const { user } = args;
  const sourcePath = args.source
    ? await uploadFile(user, args.id, `source.${args.source.ext}`, args.source.blob, args.source.blob.type || "application/octet-stream")
    : null;
  const svgPath = await uploadFile(user, args.id, "artwork.svg", args.svg, "image/svg+xml");
  const epsPath = await uploadFile(user, args.id, "artwork.eps", args.eps, "application/postscript");
  const row = {
    id: args.id,
    user_id: user.id,
    name: args.name,
    settings: args.settings,
    source_path: sourcePath,
    svg_path: svgPath,
    eps_path: epsPath,
  };
  const { data, error } = await supabase.from("projects").upsert(row).select().single();
  if (error) throw error;
  return data as SavedProject;
}

export async function listProjects(userId: string): Promise<SavedProject[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("projects")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as SavedProject[];
}

export async function deleteProject(p: SavedProject) {
  if (!supabase) return;
  const paths = [p.source_path, p.svg_path, p.eps_path].filter(Boolean) as string[];
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
  const { error } = await supabase.from("projects").delete().eq("id", p.id);
  if (error) throw error;
}

export async function signedUrl(path: string, expires = 3600): Promise<string> {
  if (!supabase) throw new Error("Supabase is not configured");
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expires);
  if (error) throw error;
  return data.signedUrl;
}
