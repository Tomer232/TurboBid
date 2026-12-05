"use client";

import { useRef, useState } from "react";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { fileProblem, type FileRules } from "@/lib/file-rules";

/** One file of a listing: already there (`item`), on its way (`progress`), or refused
 * (`problem`). */
export interface UploadRow<Item> {
  key: string;
  fileName: string | null;
  item: Item | null;
  /** From 0 to 1 while uploading, null otherwise. */
  progress: number | null;
  problem: Problem | null;
}

export interface UploadTarget<Item> {
  rules: FileRules;
  upload: (file: File, onProgress: (fraction: number) => void) => Promise<Item>;
  remove: (id: string) => Promise<void>;
}

export interface Uploads<Item> {
  rows: UploadRow<Item>[];
  add: (files: File[]) => void;
  remove: (row: UploadRow<Item>) => Promise<void>;
}

function existingRow<Item extends { id: string }>(item: Item): UploadRow<Item> {
  return { key: item.id, fileName: null, item, progress: null, problem: null };
}

/** W-3, AC-22: a listing's photos or documents as rows. Each new file uploads on its own,
 * with its own progress and its own error; deleting a row removes its file first. */
export function useUploads<Item extends { id: string }>(
  initialItems: Item[],
  target: UploadTarget<Item>,
): Uploads<Item> {
  const [rows, setRows] = useState(() => initialItems.map(existingRow));
  const nextKey = useRef(0);

  function update(key: string, change: Partial<UploadRow<Item>>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  }

  async function send(key: string, file: File) {
    const code = fileProblem(file, target.rules);
    if (code) {
      update(key, { progress: null, problem: { status: 0, code, request_id: null } });
      return;
    }
    try {
      const item = await target.upload(file, (progress) => update(key, { progress }));
      update(key, { item, progress: null });
    } catch (error) {
      update(key, { progress: null, problem: problemOf(error) });
    }
  }

  function add(files: File[]) {
    const added = files.map((file) => ({
      file,
      row: { key: `new-${nextKey.current++}`, fileName: file.name, item: null, progress: 0, problem: null },
    }));
    setRows((current) => [...current, ...added.map(({ row }) => row)]);
    for (const { file, row } of added) void send(row.key, file);
  }

  async function remove(row: UploadRow<Item>) {
    if (row.item) {
      try {
        await target.remove(row.item.id);
      } catch (error) {
        update(row.key, { problem: problemOf(error) });
        return;
      }
    }
    setRows((current) => current.filter((candidate) => candidate.key !== row.key));
  }

  return { rows, add, remove };
}
