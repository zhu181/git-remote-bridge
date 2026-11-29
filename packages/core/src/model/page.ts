/** An opaque pagination position. Never parsed by clients. */
export type Cursor = string;

/** One page of a list operation. */
export interface Page<T> {
  /** The items of this page, in host order. */
  items: T[];
  /** Cursor for the next page; absent or undefined when this is the last page. */
  cursor?: Cursor;
}
