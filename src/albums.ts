import type { Album, MaxInt } from '@spotify/web-api-ts-sdk';
import { z } from 'zod';
import { defineTool } from './tool.js';
import type { SpotifyHandlerExtra } from './types.js';
import { formatDuration, handleSpotifyRequest, spotifyFetch } from './utils.js';

const getAlbums = defineTool({
  name: 'getAlbums',
  description:
    'Get detailed information about one or more albums by their Spotify IDs',
  schema: {
    albumIds: z
      .union([z.string(), z.array(z.string()).max(20)])
      .optional()
      .describe('A single album ID or array of album IDs (max 20)'),
    ids: z
      .union([z.string(), z.array(z.string()).max(20)])
      .optional()
      .describe('Alias for albumIds'),
  },
  handler: async (args, _extra: SpotifyHandlerExtra) => {
    const raw = args.albumIds ?? args.ids;
    if (!raw) {
      return {
        content: [{ type: 'text', text: 'Error: albumIds is required' }],
      };
    }
    const albumIds = raw;
    const ids = Array.isArray(albumIds) ? albumIds : [albumIds];

    if (ids.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: No album IDs provided',
          },
        ],
      };
    }

    try {
      // The batch endpoint (GET /albums?ids=) was removed in the February
      // 2026 Web API changes, so fetch each album individually. A failure on
      // one ID marks just that album as not found; if every request fails,
      // surface the first error (e.g. an auth problem) instead.
      const results = await Promise.allSettled(
        ids.map((id) =>
          spotifyFetch<Album>(`albums/${encodeURIComponent(id)}`),
        ),
      );
      if (results.every((r) => r.status === 'rejected')) {
        throw (results[0] as PromiseRejectedResult).reason;
      }
      const albums = results.map((r) =>
        r.status === 'fulfilled' ? r.value : null,
      );

      if (albums.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No albums found for the provided IDs',
            },
          ],
        };
      }

      if (albums.length === 1 && albums[0]) {
        const album = albums[0];
        const artists = album.artists.map((a) => a.name).join(', ');
        const releaseDate = album.release_date;
        const totalTracks = album.total_tracks;
        const albumType = album.album_type;

        return {
          content: [
            {
              type: 'text',
              text: `# Album Details\n\n**Name**: "${album.name}"\n**Artists**: ${artists}\n**Release Date**: ${releaseDate}\n**Type**: ${albumType}\n**Total Tracks**: ${totalTracks}\n**ID**: ${album.id}`,
            },
          ],
        };
      }

      const formattedAlbums = albums
        .map((album, i) => {
          if (!album) return `${i + 1}. [Album not found]`;

          const artists = album.artists.map((a) => a.name).join(', ');
          return `${i + 1}. "${album.name}" by ${artists} (${album.release_date}) - ${album.total_tracks} tracks - ID: ${album.id}`;
        })
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text: `# Multiple Albums\n\n${formattedAlbums}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error getting albums: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  },
});

const getAlbumTracks = defineTool({
  name: 'getAlbumTracks',
  description: 'Get tracks from a specific album with pagination support',
  schema: {
    albumId: z.string().describe('The Spotify ID of the album'),
    album_id: z.string().optional().describe('Alias for albumId'),
    limit: z
      .number()
      .min(1)
      .max(50)
      .optional()
      .describe('Maximum number of tracks to return (1-50)'),
    offset: z
      .number()
      .min(0)
      .optional()
      .describe('Offset for pagination (0-based index)'),
  },
  handler: async (args, _extra: SpotifyHandlerExtra) => {
    const albumId = args.albumId ?? args.album_id;
    const { limit = 20, offset = 0 } = args;
    if (!albumId) {
      return {
        content: [{ type: 'text', text: 'Error: albumId is required' }],
      };
    }

    try {
      const tracks = await handleSpotifyRequest(async (spotifyApi) => {
        return await spotifyApi.albums.tracks(
          albumId,
          undefined,
          limit as MaxInt<50>,
          offset,
        );
      });

      if (tracks.items.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: 'No tracks found in this album',
            },
          ],
        };
      }

      const formattedTracks = tracks.items
        .map((track, i) => {
          if (!track) return `${i + 1}. [Track not found]`;

          const artists = track.artists.map((a) => a.name).join(', ');
          const duration = formatDuration(track.duration_ms);
          const explicit = track.explicit ? ' [E]' : '';
          return `${offset + i + 1}. "${track.name}"${explicit} by ${artists} (${duration}) - ID: ${track.id}`;
        })
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text: `# Album Tracks (${offset + 1}-${offset + tracks.items.length} of ${tracks.total})\n\n${formattedTracks}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error getting album tracks: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  },
});

const saveOrRemoveAlbumForUser = defineTool({
  name: 'saveOrRemoveAlbumForUser',
  description: 'Save or remove albums from the user\'s "Your Music" library',
  schema: {
    albumIds: z
      .array(z.string())
      .max(20)
      .describe('Array of Spotify album IDs (max 20)'),
    action: z
      .enum(['save', 'remove'])
      .describe('Action to perform: save or remove albums'),
  },
  handler: async (args, _extra: SpotifyHandlerExtra) => {
    const { albumIds, action } = args;

    if (albumIds.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: No album IDs provided',
          },
        ],
      };
    }

    try {
      // PUT/DELETE /me/albums were removed in the February 2026 Web API
      // changes; /me/library takes Spotify URIs instead of IDs.
      await spotifyFetch('me/library', {
        method: action === 'save' ? 'PUT' : 'DELETE',
        query: { uris: albumIds.map((id) => `spotify:album:${id}`).join(',') },
      });

      const actionPastTense = action === 'save' ? 'saved' : 'removed';
      const preposition = action === 'save' ? 'to' : 'from';

      return {
        content: [
          {
            type: 'text',
            text: `Successfully ${actionPastTense} ${albumIds.length} album${albumIds.length === 1 ? '' : 's'} ${preposition} your library`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error ${action === 'save' ? 'saving' : 'removing'} albums: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  },
});

const checkUsersSavedAlbums = defineTool({
  name: 'checkUsersSavedAlbums',
  description: 'Check if albums are saved in the user\'s "Your Music" library',
  schema: {
    albumIds: z
      .array(z.string())
      .max(20)
      .describe('Array of Spotify album IDs to check (max 20)'),
  },
  handler: async (args, _extra: SpotifyHandlerExtra) => {
    const { albumIds } = args;

    if (albumIds.length === 0) {
      return {
        content: [
          {
            type: 'text',
            text: 'Error: No album IDs provided',
          },
        ],
      };
    }

    try {
      // GET /me/albums/contains was removed in the February 2026 Web API
      // changes; /me/library/contains takes Spotify URIs instead of IDs.
      const savedStatus = await spotifyFetch<boolean[]>('me/library/contains', {
        query: { uris: albumIds.map((id) => `spotify:album:${id}`).join(',') },
      });

      const formattedResults = albumIds
        .map((albumId, i) => {
          const isSaved = savedStatus[i];
          return `${i + 1}. ${albumId}: ${isSaved ? 'Saved' : 'Not saved'}`;
        })
        .join('\n');

      return {
        content: [
          {
            type: 'text',
            text: `# Album Save Status\n\n${formattedResults}`,
          },
        ],
      };
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error checking saved albums: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  },
});

export const albumTools = [
  getAlbums,
  getAlbumTracks,
  saveOrRemoveAlbumForUser,
  checkUsersSavedAlbums,
];
