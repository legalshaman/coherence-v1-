/** Shared domain config shape for wiki compile. */

/**
 * @typedef {{
 *   id: string
 *   frameIds: string[]
 *   title: string
 *   summary: string
 *   match: RegExp
 *   preferIds: string[]
 * }} Pathway
 * @typedef {{
 *   id: string
 *   title: string
 *   aliases: string[]
 *   match: RegExp
 *   frameIds: string[]
 * }} Entity
 * @typedef {{
 *   id: string
 *   label: string
 *   matterTypes: string[]
 *   framePrefix: string
 *   /** Catalogue collection ids to pull articles from (priority order) */
 *   sourceCollections: string[]
 *   /** Extra keyword filter when selecting from large catalogues */
 *   articleMatch: RegExp
 *   /** Drop articles whose blob matches (optional) */
 *   articleExclude?: RegExp
 *   /**
 *    * For wiki-guides only: require path/topic to contain one of these Areas
 *    * (e.g. "Home and Housing"). Replaces keyword articleMatch for that collection.
 *    */
 *   wikiGuideAreas?: string[]
 *   /** Skip compiled topic pages whose title matches (optional) */
 *   excludeTopics?: RegExp[]
 *   maxArticles: number
 *   pathways: Pathway[]
 *   entities: Entity[]
 * }} DomainConfig
 */

export {}
