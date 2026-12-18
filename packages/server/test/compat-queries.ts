/**
 * GraphQL documents extracted verbatim from gh 2.105.0 (cli/cli tag v2.105.0),
 * copied under `.scratch/gh-source/` (directory separators mapped to `_`, e.g.
 * `pkg/cmd/pr/list/http.go` → `pkg_cmd_pr_list_http.go`).
 *
 * gh builds some of these documents by hand (struct literals in `http.go`
 * files) and materializes others through `api/query_builder.go`, which
 * expands pseudo-fields (e.g. `commitsCount` → `commits{totalCount}`) and
 * object fields into typed selections depending on the `--json` flags the
 * command was given. Documents below that pass through `query_builder.go`
 * quote the expansion exactly as `api_query_builder.go` emits it (its
 * `shortenQuery` step only strips whitespace, which we restore for
 * readability); the selection sets are the command's *default* field set,
 * materialized from the command source (e.g. `pkg_cmd_pr_list_list.go`).
 * Each document cites the cli/cli files it was extracted from.
 */

export interface CompatQueryDocument {
  /** Variable values the operation is sent with. */
  variables: Record<string, unknown>;
  /** The GraphQL document (query/mutation text plus fragment definitions). */
  document: string;
  /** Name of the executable operation inside `document`. */
  operationName: string;
}

/**
 * `gh pr list` default expansion.
 * Wrapper: pkg_cmd_pr_list_http.go (PullRequestSearch struct).
 * Fragment: api_query_builder.go PullRequestGraphQL() over the default field
 * set in pkg_cmd_pr_list_list.go (number, title, state, url, headRefName,
 * headRepositoryOwner, isCrossRepository, isDraft, createdAt).
 */
export const PR_LIST_QUERY = `
query PullRequestSearch($q: String!, $type: SearchType!, $limit: Int!, $endCursor: String,) {
    search(query: $q, type: $type, first: $limit, after: $endCursor) {
        issueCount
        nodes {
            ...pr
        }
        pageInfo {
            hasNextPage
            endCursor
        }
    }
}

fragment pr on PullRequest {
    number
    title
    state
    url
    headRefName
    headRepositoryOwner {
        id
        login
        ... on User {
            name
        }
    }
    isCrossRepository
    isDraft
    createdAt
}
`;

/**
 * `gh pr list --json author,assignees,labels,milestone,reviews,reviewRequests,headRepository`
 * — a representative `--json` expansion of the same wrapper.
 * Wrapper: pkg_cmd_pr_list_http.go; fragment: api_query_builder.go
 * PullRequestGraphQL() (expansion set built from the requested --json keys).
 */
export const PR_LIST_JSON_QUERY = `
query PullRequestSearch($q: String!, $type: SearchType!, $limit: Int!, $endCursor: String,) {
    search(query: $q, type: $type, first: $limit, after: $endCursor) {
        issueCount
        nodes {
            ...pr
        }
        pageInfo {
            hasNextPage
            endCursor
        }
    }
}

fragment pr on PullRequest {
    author {
        login
        ... on User {
            id
            name
        }
    }
    assignees(first: 100) {
        nodes {
            id
            login
            name
            databaseId
        }
        totalCount
    }
    labels(first: 100) {
        nodes {
            id
            name
            description
            color
        }
        totalCount
    }
    milestone {
        number
        title
        description
        dueOn
    }
    reviews(first: 100) {
        nodes {
            id
            author {
                login
            }
            authorAssociation
            submittedAt
            body
            state
            commit {
                oid
            }
            reactionGroups {
                content
                users {
                    totalCount
                }
            }
        }
        pageInfo {
            hasNextPage
            endCursor
        }
        totalCount
    }
    reviewRequests(first: 100) {
        nodes {
            requestedReviewer {
                __typename
                ... on User {
                    login
                    name
                }
                ... on Bot {
                    login
                }
                ... on Team {
                    organization {
                        login
                    }
                    name
                    slug
                }
            }
        }
    }
    headRepository {
        id
        name
        nameWithOwner
    }
}
`;

/**
 * `gh pr view` default expansion.
 * Wrapper: the shared lookup in pkg/cmd/pr/shared/finder.go reuses the same
 * PullRequestSearch document from pkg_cmd_pr_list_http.go (not part of the
 * extract; noted here). Fragment: api_query_builder.go PullRequestGraphQL()
 * over the default field set in pkg_cmd_pr_view_view.go.
 */
export const PR_VIEW_QUERY = `
query PullRequestSearch($q: String!, $type: SearchType!, $limit: Int!, $endCursor: String,) {
    search(query: $q, type: $type, first: $limit, after: $endCursor) {
        issueCount
        nodes {
            ...pr
        }
        pageInfo {
            hasNextPage
            endCursor
        }
    }
}

fragment pr on PullRequest {
    url
    number
    title
    state
    body
    author {
        login
        ... on User {
            id
            name
        }
    }
    autoMergeRequest {
        authorEmail
        commitBody
        commitHeadline
        mergeMethod
        enabledAt
        enabledBy {
            login
            ... on User {
                id
                name
            }
        }
    }
    isDraft
    maintainerCanModify
    mergeable
    additions
    deletions
    commits {
        totalCount
    }
    baseRefName
    headRefName
    headRepositoryOwner {
        id
        login
        ... on User {
            name
        }
    }
    headRepository {
        id
        name
        nameWithOwner
    }
    isCrossRepository
    reviewRequests(first: 100) {
        nodes {
            requestedReviewer {
                __typename
                ... on User {
                    login
                    name
                }
                ... on Bot {
                    login
                }
                ... on Team {
                    organization {
                        login
                    }
                    name
                    slug
                }
            }
        }
    }
    reviews(first: 100) {
        nodes {
            id
            author {
                login
            }
            authorAssociation
            submittedAt
            body
            state
            commit {
                oid
            }
            reactionGroups {
                content
                users {
                    totalCount
                }
            }
        }
        pageInfo {
            hasNextPage
            endCursor
        }
        totalCount
    }
    assignees(first: 100) {
        nodes {
            id
            login
            name
            databaseId
        }
        totalCount
    }
    labels(first: 100) {
        nodes {
            id
            name
            description
            color
        }
        totalCount
    }
    projectCards(first: 100) {
        nodes {
            project {
                name
            }
            column {
                name
            }
        }
        totalCount
    }
    projectItems(first: 100) {
        nodes {
            id
            project {
                id
                title
            }
            status: fieldValueByName(name: "Status") {
                ... on ProjectV2ItemFieldSingleSelectValue {
                    optionId
                    name
                }
            }
        }
        totalCount
    }
    milestone {
        number
        title
        description
        dueOn
    }
    comments(first: 100) {
        nodes {
            id
            author {
                login
                ... on User {
                    id
                    name
                }
            }
            authorAssociation
            body
            createdAt
            includesCreatedEdit
            isMinimized
            minimizedReason
            reactionGroups {
                content
                users {
                    totalCount
                }
            }
            url
            viewerDidAuthor
        }
        pageInfo {
            hasNextPage
            endCursor
        }
        totalCount
    }
    reactionGroups {
        content
        users {
            totalCount
        }
    }
    createdAt
    statusCheckRollup: commits(last: 1) {
        nodes {
            commit {
                statusCheckRollup {
                    contexts(first: 100) {
                        nodes {
                            __typename
                            ... on StatusContext {
                                context
                                state
                                targetUrl
                                createdAt
                                description
                            }
                            ... on CheckRun {
                                name
                                checkSuite {
                                    workflowRun {
                                        workflow {
                                            name
                                        }
                                    }
                                }
                                status
                                conclusion
                                startedAt
                                completedAt
                                detailsUrl
                            }
                        }
                        pageInfo {
                            hasNextPage
                            endCursor
                        }
                    }
                }
            }
        }
    }
}
`;

/**
 * Merge-text lookup performed by `gh pr merge` before mutating.
 * Verbatim struct literal from pkg_cmd_pr_merge_http.go. gh tolerates older
 * servers answering "Field 'viewerMergeHeadlineText' doesn't exist".
 */
export const PR_MERGE_TEXT_QUERY = `
query PullRequestMergeText($prID: ID!, $method: PullRequestMergeMethod!) {
    node(id: $prID) {
        __typename
        ...on PullRequest {
            viewerMergeHeadlineText(mergeType: $method)
            viewerMergeBodyText(mergeType: $method)
        }
    }
}
`;

/**
 * `gh pr merge` mutation. Verbatim struct literal from
 * pkg_cmd_pr_merge_http.go — the payload selection is exactly
 * `clientMutationId`; gh does not read anything else from the response.
 */
export const PR_MERGE_MUTATION = `
mutation PullRequestMerge($input: MergePullRequestInput!) {
    mergePullRequest(input: $input) {
        clientMutationId
    }
}
`;

/**
 * `gh issue status` — the only issue-list document in api_queries_issue.go.
 * Wrapper and fragment materialized verbatim: IssueGraphQL() over the default
 * field set of pkg_cmd_issue_view_view.go, shared by the issue lookup in
 * pkg/cmd/issue/shared/lookup.go (that finder wrapper is not part of the
 * extract; noted here). The detector adds blockedBy/blocking alongside the
 * default fields.
 */
export const ISSUE_STATUS_QUERY = `
query IssueStatus($owner: String!, $repo: String!, $viewer: String!, $per_page: Int = 10) {
    repository(owner: $owner, name: $repo) {
        hasIssuesEnabled
        assigned: issues(
            filterBy: {assignee: $viewer, states: OPEN},
            first: $per_page,
            orderBy: {field: UPDATED_AT, direction: DESC}
        ) {
            totalCount
            nodes {
                ...issue
            }
        }
        mentioned: issues(
            filterBy: {mentioned: $viewer, states: OPEN},
            first: $per_page,
            orderBy: {field: UPDATED_AT, direction: DESC}
        ) {
            totalCount
            nodes {
                ...issue
            }
        }
        authored: issues(
            filterBy: {createdBy: $viewer, states: OPEN},
            first: $per_page,
            orderBy: {field: UPDATED_AT, direction: DESC}
        ) {
            totalCount
            nodes {
                ...issue
            }
        }
    }
}

fragment issue on Issue {
    id
    number
    url
    state
    createdAt
    title
    body
    author {
        login
        ... on User {
            id
            name
        }
    }
    milestone {
        number
        title
        description
        dueOn
    }
    assignees(first: 100) {
        nodes {
            id
            login
            name
            databaseId
        }
        totalCount
    }
    labels(first: 100) {
        nodes {
            id
            name
            description
            color
        }
        totalCount
    }
    reactionGroups {
        content
        users {
            totalCount
        }
    }
    comments(last: 1) {
        nodes {
            author {
                login
                ... on User {
                    id
                    name
                }
            }
            authorAssociation
            body
            createdAt
            includesCreatedEdit
            isMinimized
            minimizedReason
            reactionGroups {
                content
                users {
                    totalCount
                }
            }
        }
        totalCount
    }
    projectItems(first: 100) {
        nodes {
            id
            project {
                id
                title
            }
            status: fieldValueByName(name: "Status") {
                ... on ProjectV2ItemFieldSingleSelectValue {
                    optionId
                    name
                }
            }
        }
        totalCount
    }
    stateReason
    issueType {
        id
        name
        description
        color
    }
    parent {
        id
        number
        title
        url
        state
        repository {
            nameWithOwner
        }
    }
    subIssues(first: 100) {
        nodes {
            id
            number
            title
            url
            state
            repository {
                nameWithOwner
            }
        }
        totalCount
    }
    subIssuesSummary {
        total
        completed
        percentCompleted
    }
    blockedBy(first: 50) {
        nodes {
            id
            number
            title
            url
            state
            repository {
                nameWithOwner
            }
        }
        totalCount
    }
    blocking(first: 50) {
        nodes {
            id
            number
            title
            url
            state
            repository {
                nameWithOwner
            }
        }
        totalCount
    }
}
`;

/**
 * `gh issue create` mutation. Verbatim from api_queries_issue.go.
 */
export const ISSUE_CREATE_MUTATION = `
mutation IssueCreate($input: CreateIssueInput!) {
    createIssue(input: $input) {
        issue {
            id
            url
        }
    }
}
`;

/**
 * `gh issue close` mutation. Verbatim struct literal from
 * pkg_cmd_issue_close_close.go — payload selection is exactly `issue { id }`.
 */
export const ISSUE_CLOSE_MUTATION = `
mutation IssueClose($input: CloseIssueInput!) {
    closeIssue(input: $input) {
        issue {
            id
        }
    }
}
`;

/**
 * `gh issue comment` mutation. Verbatim struct literal `CommentCreate` from
 * api_queries_comments.go — payload selection is exactly
 * `commentEdge { node { url } }`.
 */
export const ISSUE_COMMENT_MUTATION = `
mutation CommentCreate($input: AddCommentInput!) {
    addComment(input: $input) {
        commentEdge {
            node {
                url
            }
        }
    }
}
`;

/**
 * Issue node-id lookup used before commenting/closing. Verbatim from
 * api_queries_issue.go (the shared lookup wrapper around it is not part of
 * the extract; noted here).
 */
export const ISSUE_NODE_ID_QUERY = `
query IssueNodeID($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
        issue(number: $number) {
            id
        }
    }
}
`;

/**
 * `gh label list`. Wrapper and fragment verbatim from pkg_cmd_label_http.go.
 */
export const LABEL_LIST_QUERY = `
fragment label on Label {
    color
    description
    name
}

query LabelList($owner: String!, $repo: String!, $limit: Int!, $endCursor: String, $query: String, $orderBy: LabelOrder) {
    repository(owner: $owner, name: $repo) {
        labels(first: $limit, after: $endCursor, query: $query, orderBy: $orderBy) {
            totalCount,
            nodes {
                ...label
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
 * `gh repo view`. Wrapper from pkg_cmd_repo_view.go and the fragment from
 * api_query_builder.go — reduced to the fields this facade can source (amendment 50): the full
 * gh selection also asks for fields that stay absent (chapter 11 §4).
 */
export const REPO_VIEW_QUERY = `
fragment repo on Repository {
    name
    owner {
        login
    }
    description
}

query RepositoryInfo($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
        ...repo
    }
}
`;

/**
 * `gh repo view --json`. The wrapper is the same `RepositoryInfo` query; the selection adds the
 * fields of gh's `RepositoryFields` that the canonical model carries (amendment 50).
 */
export const REPO_VIEW_JSON_QUERY = `
fragment repo on Repository {
    name
    owner {
        login
    }
    description
    sshUrl
    isPrivate
    visibility
    homepageUrl
    stargazerCount
    forkCount
    isArchived
    isTemplate
    createdAt
    updatedAt
    pushedAt
    repositoryTopics(first: 10) {
        totalCount
        nodes {
            topic {
                name
            }
        }
    }
    primaryLanguage {
        name
    }
    licenseInfo {
        key
        name
        nickname
        spdxId
    }
    watchers {
        totalCount
    }
    mergeCommitAllowed
    rebaseMergeAllowed
    squashMergeAllowed
}

query RepositoryInfo($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
        ...repo
    }
}
`;

/**
 * `gh issue list`. Wrapper verbatim from pkg_cmd_issue_list_http.go and the fragment from
 * api_query_builder.go (amendment 50).
 */
export const ISSUE_LIST_QUERY = `
fragment issue on Issue {
    number
    title
    url
    state
    updatedAt
    labels(first: 100) {
        nodes {
            id
            name
            description
            color
        }
        totalCount
    }
    stateReason
}

query IssueList($owner: String!, $repo: String!, $limit: Int, $endCursor: String, $states: [IssueState!] = OPEN, $assignee: String, $author: String, $mention: String) {
    repository(owner: $owner, name: $repo) {
        hasIssuesEnabled
        issues(first: $limit, after: $endCursor, orderBy: { field: CREATED_AT, direction: DESC }, states: $states, filterBy: { assignee: $assignee, createdBy: $author, mentioned: $mention }) {
            totalCount
            nodes {
                ...issue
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
 * `gh pr create` mutation. Verbatim from api_queries_pr.go — payload selection is exactly
 * `pullRequest { id url }` (amendment 50).
 */
export const PR_CREATE_MUTATION = `
mutation PullRequestCreate($input: CreatePullRequestInput!) {
    createPullRequest(input: $input) {
        pullRequest {
            id
            url
        }
    }
}
`;
