import type { ContentComment } from '../data-access/content-api.service';

export function removeCommentThread(comments: ContentComment[], commentId: string): ContentComment[] {
  const children = new Map<string, string[]>();
  for (const comment of comments) {
    if (!comment.parentCommentId) continue;
    const siblings = children.get(comment.parentCommentId) ?? [];
    siblings.push(comment.id);
    children.set(comment.parentCommentId, siblings);
  }
  const removed = new Set([commentId]);
  for (const id of removed) {
    for (const child of children.get(id) ?? []) removed.add(child);
  }
  return comments.filter(comment => !removed.has(comment.id));
}

export function setLocalLike<T extends { likedByMe: boolean; likesCount: number }>(item: T, liked: boolean): T {
  if (item.likedByMe === liked) return item;
  return { ...item, likedByMe: liked, likesCount: Math.max(0, item.likesCount + (liked ? 1 : -1)) };
}
