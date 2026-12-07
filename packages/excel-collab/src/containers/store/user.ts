import type { UserItem } from '../../types';

import { createStore } from 'zustand/vanilla';

export type UserInfo = {
  clientId: number;
  /** Stable display name of this user (see `resolveUserName`). */
  userName: string;
  users: UserItem[];
  fileId: string;
  fileName: string;
};

export type UserInfoAction = {
  setUsers(users: UserItem[]): void;
  setClientId(clientId: number): void;
  setUserName(userName: string): void;
  setFileName(name: string): void;
  setFileInfo(id: string, name: string): void;
};

export const createUserInfoStore = () =>
  createStore<UserInfo & UserInfoAction>((set) => ({
    clientId: 0,
    userName: '',
    users: [],
    fileId: '',
    fileName: '',
    setUsers(users) {
      set({ users });
    },
    setClientId(clientId) {
      set({ clientId });
    },
    setUserName(userName) {
      set({ userName });
    },
    setFileName(name) {
      set({ fileName: name });
    },
    setFileInfo(id, name) {
      set({ fileId: id, fileName: name });
    },
  }));
