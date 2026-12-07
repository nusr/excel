import { useState } from 'react';
import { v4 } from 'uuid';
import type { CommentItem, IRange } from '../../../types';
import i18n from '../../../i18n';
import { ConfirmDialog } from '../../../component/ConfirmDialog';
import { TextArea } from '../../../component/TextField';
import { Button } from '../../../component/Button';
import { useExcel, useUserInfo } from '../../store';
import {
  getCommentItems,
  isCommentResolved,
  findMentions,
  splitMentions,
  intToColumnName,
  userDisplayName,
  type MentionNotice,
  type MentionCandidate,
} from '../../../util';
import styles from './index.module.css';

function createComment(author: string, text: string, mentions: string[]): CommentItem {
  return {
    id: v4(),
    author,
    text,
    time: Date.now(),
    ...(mentions.length ? { mentions } : {}),
  };
}

interface Props {
  range: IRange;
  onClose: () => void;
}

/**
 * Shows the comment thread of a cell: reply on confirm, edit / delete single comments, and
 * resolve or reopen the whole thread.
 */
export function CommentDialog({ range, onClose }: Props) {
  const { controller, awareness, mentionDirectory } = useExcel();
  const clientId = useUserInfo((s) => s.clientId);
  const userName = useUserInfo((s) => s.userName);
  const users = useUserInfo((s) => s.users);
  const [items, setItems] = useState<CommentItem[]>(() =>
    getCommentItems(controller.getCell(range)?.comment),
  );
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const author = userName || `${i18n.t('user-name')} ${clientId || ''}`.trim();
  const candidates = users.map((user) => ({
    clientId: user.clientId,
    name: userDisplayName(user, i18n.t('user-name')),
  }));
  const mentionedUsers: MentionCandidate[] = [
    ...candidates,
    ...(mentionDirectory ?? []).map((user) => ({
      directoryId: user.id,
      name: user.name,
      ...(user.email ? { email: user.email } : {}),
    })),
  ].filter(
    (user, index, list) =>
      list.findIndex((item) => item.name.toLocaleLowerCase() === user.name.toLocaleLowerCase()) ===
      index,
  );
  const insertMention = (name: string) =>
    setText((old) => `${old}${old && !old.endsWith(' ') ? ' ' : ''}@${name} `);
  const notify = (comment: CommentItem, mentioned: MentionCandidate[]) => {
    if (mentioned.length === 0) return;
    const sheetName = controller.getSheetInfo(range.sheetId)?.name ?? '';
    const notice = {
      recipients: mentioned.map((item) => ({
        id: item.directoryId ? `directory:${item.directoryId}` : `client:${item.clientId}`,
        name: item.name,
        ...(item.email ? { email: item.email } : {}),
        ...(item.clientId === undefined ? {} : { clientId: item.clientId }),
      })),
      from: author,
      cell: `${sheetName}!${intToColumnName(range.col)}${range.row + 1}`,
      text: comment.text,
      time: comment.time,
    };
    controller.emit('mention', notice);
    const to = mentioned.flatMap((item) => (item.clientId === undefined ? [] : [item.clientId]));
    if (awareness && to.length) {
      const awarenessNotice: MentionNotice = {
        id: v4(),
        to,
        from: notice.from,
        cell: notice.cell,
        text: notice.text,
        time: notice.time,
      };
      awareness.setLocalStateField('mention', awarenessNotice);
    }
  };
  const resolved = isCommentResolved(items);
  const save = (next: CommentItem[]) => {
    controller.updateCellMeta({ comment: next.length ? next : undefined }, range);
    setItems(next);
  };
  const remove = (id: string) => {
    const next = items.filter((item) => item.id !== id);
    // The resolved flag lives on the first item; carry it over when that one is removed.
    if (next.length && resolved && items[0].id === id) next[0] = { ...next[0], resolved: true };
    save(next);
  };
  const commitEdit = () => {
    if (!editing) return;
    const body = editing.text.trim();
    if (body) save(items.map((item) => (item.id === editing.id ? { ...item, text: body } : item)));
    setEditing(null);
  };
  const reply = (body: string) => {
    if (!body) return;
    const mentioned = findMentions(body, mentionedUsers);
    const comment = createComment(
      author,
      body,
      mentioned.map((item) => item.name),
    );
    save([...items, comment]);
    notify(comment, mentioned);
  };
  const toggleResolved = () => {
    if (!items.length) return;
    save([{ ...items[0], resolved: !resolved }, ...items.slice(1)]);
  };
  return (
    <ConfirmDialog
      title={i18n.t(items.length ? 'edit-comment' : 'insert-comment')}
      isOpen={true}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOk={() => {
        reply(text.trim());
        return true;
      }}
    >
      <div className={styles.form} data-testid="comment-dialog">
        {resolved && (
          <div className={styles.resolvedBadge} data-testid="comment-resolved">
            {i18n.t('comment-resolved')}
          </div>
        )}
        {items.length > 0 && (
          <div className={styles.thread}>
            {items.map((item) => (
              <div className={styles.commentItem} key={item.id} data-testid="comment-item">
                <div className={styles.commentMeta}>
                  <span>{item.author || i18n.t('user-name')}</span>
                  <span>{item.time ? new Date(item.time).toLocaleString() : ''}</span>
                </div>
                {editing?.id === item.id ? (
                  <TextArea
                    aria-label={i18n.t('edit-comment')}
                    value={editing.text}
                    onChange={(value) => setEditing({ id: item.id, text: value })}
                    autoFocus
                    inputProps={{ 'data-testid': 'comment-edit-input', rows: 2 }}
                  />
                ) : (
                  splitMentions(item.text, item.mentions ?? []).map((part, index) =>
                    part.mention ? (
                      <strong key={index} className={styles.mention}>
                        {part.text}
                      </strong>
                    ) : (
                      <span key={index}>{part.text}</span>
                    ),
                  )
                )}
                <div className={styles.actions}>
                  {editing?.id === item.id ? (
                    <Button
                      variant="quiet"
                      data-testid="comment-edit-save"
                      aria-label={i18n.t('save')}
                      onPress={commitEdit}
                    >
                      {i18n.t('save')}
                    </Button>
                  ) : (
                    <Button
                      variant="quiet"
                      data-testid="comment-edit"
                      aria-label={i18n.t('edit')}
                      onPress={() => setEditing({ id: item.id, text: item.text })}
                    >
                      {i18n.t('edit')}
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    data-testid="comment-delete"
                    aria-label={i18n.t('delete')}
                    onPress={() => remove(item.id)}
                  >
                    {i18n.t('delete')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
        {mentionedUsers.length > 0 && (
          <div className={styles.mentionList} data-testid="comment-mention-list">
            <span>{i18n.t('mention-people')}</span>
            {mentionedUsers.map((item) => (
              <Button
                key={item.clientId ?? item.directoryId}
                variant="quiet"
                data-testid="comment-mention"
                aria-label={`@${item.name}`}
                onPress={() => insertMention(item.name)}
              >
                @{item.name}
              </Button>
            ))}
          </div>
        )}
        <TextArea
          aria-label={i18n.t(items.length ? 'reply' : 'insert-comment')}
          placeholder={i18n.t(items.length ? 'reply' : 'insert-comment')}
          value={text}
          onChange={setText}
          autoFocus={!items.length}
          inputProps={{ 'data-testid': 'comment-input', rows: 3 }}
        />
        {items.length > 0 && (
          <div className={styles.actions}>
            <Button
              variant="quiet"
              data-testid="comment-resolve"
              aria-label={i18n.t(resolved ? 'reopen-comment' : 'resolve-comment')}
              onPress={toggleResolved}
            >
              {i18n.t(resolved ? 'reopen-comment' : 'resolve-comment')}
            </Button>
            <Button
              variant="quiet"
              aria-label={i18n.t('delete-comment')}
              data-testid="comment-delete-all"
              onPress={() => save([])}
            >
              {i18n.t('delete-comment')}
            </Button>
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
