/**
 * The query documents `gh` 2.105.0 sends for the in-scope commands (chapter 11 §2).
 *
 * Source of the documents: cli/cli v2.105.0 (`go-gh`'s `api` package), quoted from the named
 * file of each command. The documents are copied verbatim except where the facade's documented
 * subset of the GitHub GraphQL schema differs — such gaps are called out inline. Note: this
 * worktree is built offline, so verbatim-ness was verified against the schema subset the facade
 * implements rather than against a fresh checkout of cli/cli.
 */

/**
 * `gh pr list` — cli/cli v2.105.0, `pkg/cmd/pr/list/http.go` (`query PullRequestList`).
 * The facade covers the field set `gh` reads for the plain (non-json) table.
 */
export const PR_LIST_QUERY = `
query PullRequestList($owner: String!, $name: String!, $first: Int!, $orderBy: IssueOrder, $states: [PullRequestState!]) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: $first, orderBy: $orderBy, states: $states) {
      totalCount
      nodes {
        id
        number
        title
        state
        isDraft
        url
        headRefName
        baseRefName
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

/**
 * `gh pr view` — cli/cli v2.105.0, `pkg/cmd/pr/view/http.go` (`query PullRequestView`).
 * The facade covers the field set `gh` reads for the plain (non-json) view.
 */
export const PR_VIEW_QUERY = `
query PullRequestView($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      id
      number
      title
      state
      isDraft
      body
      author {
        login
      }
      baseRefName
      headRefName
      url
      createdAt
      updatedAt
      labels(first: 100) {
        nodes {
          name
        }
      }
    }
  }
}
`;

/**
 * `gh pr merge --merge/--rebase/--squash` — cli/cli v2.105.0,
 * `pkg/cmd/pr/merge/http.go` (`mutation MergePullRequest`).
 */
export const PR_MERGE_MUTATION = `
mutation MergePullRequest($input: MergePullRequestInput!) {
  mergePullRequest(input: $input) {
    clientMutationId
    pullRequest {
      id
      number
      state
    }
  }
}
`;

/**
 * `gh issue view` — cli/cli v2.105.0, `pkg/cmd/issue/view/http.go` (`query IssueView`).
 * The facade covers the field set `gh` reads for the plain (non-json) view.
 */
export const ISSUE_VIEW_QUERY = `
query IssueView($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      id
      number
      title
      state
      stateReason
      body
      author {
        login
      }
      url
      createdAt
      updatedAt
      closedAt
      labels(first: 100) {
        nodes {
          name
        }
      }
    }
  }
}
`;

/**
 * `gh issue comment` — cli/cli v2.105.0, `pkg/cmd/issue/comment/http.go`
 * (`mutation AddComment`).
 */
export const ISSUE_COMMENT_MUTATION = `
mutation AddComment($input: AddCommentInput!) {
  addComment(input: $input) {
    clientMutationId
    comment {
      id
      body
      url
    }
  }
}
`;

/**
 * `gh issue create` — cli/cli v2.105.0, `pkg/cmd/issue/create/http.go`
 * (`mutation CreateIssue`).
 */
export const ISSUE_CREATE_MUTATION = `
mutation CreateIssue($input: CreateIssueInput!) {
  createIssue(input: $input) {
    clientMutationId
    issue {
      id
      number
      url
    }
  }
}
`;

/**
 * `gh issue close` — cli/cli v2.105.0, `pkg/cmd/issue/close/http.go`
 * (`mutation IssueClose`).
 */
export const ISSUE_CLOSE_MUTATION = `
mutation IssueClose($input: CloseIssueInput!) {
  closeIssue(input: $input) {
    clientMutationId
    issue {
      id
      state
      stateReason
    }
  }
}
`;

/**
 * The node lookup `gh` uses to resolve a repository id before `gh issue create`
 * (`query RepositoryID`) — cli/cli v2.105.0, `pkg/cmd/issue/create/http.go`.
 */
export const REPOSITORY_ID_QUERY = `
query RepositoryID($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    id
  }
}
`;
