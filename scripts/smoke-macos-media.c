// Run against the packaged libmpv, with no display, audio device or network input.
#include <mpv/client.h>
#include <stdio.h>
#include <stdlib.h>

static void check(int result) {
    if (result < 0) {
        fprintf(stderr, "libmpv: %s\n", mpv_error_string(result));
        exit(1);
    }
}

int main(void) {
    mpv_handle *player = mpv_create();
    if (!player) return 1;
    check(mpv_set_option_string(player, "config", "no"));
    check(mpv_set_option_string(player, "vo", "null"));
    check(mpv_set_option_string(player, "ao", "null"));
    check(mpv_set_option_string(player, "hwdec", "no"));
    check(mpv_initialize(player));
    const char *args[] = {"loadfile", "fixture.mp4", NULL};
    check(mpv_command(player, args));

    int loaded = 0, decoded = 0, eof = 0;
    for (int i = 0; i < 100; ++i) {
        mpv_event *event = mpv_wait_event(player, 0.25);
        if (event->event_id == MPV_EVENT_FILE_LOADED) loaded = 1;
        if (event->event_id == MPV_EVENT_PLAYBACK_RESTART) {
            int64_t width = 0, rate = 0;
            check(mpv_get_property(player, "width", MPV_FORMAT_INT64, &width));
            check(mpv_get_property(player, "audio-params/samplerate", MPV_FORMAT_INT64, &rate));
            decoded = width == 320 && rate == 48000;
        }
        if (event->event_id == MPV_EVENT_END_FILE) {
            eof = ((mpv_event_end_file *)event->data)->reason == MPV_END_FILE_REASON_EOF;
            break;
        }
    }
    mpv_terminate_destroy(player);
    printf("libmpv loaded=%d audio/video=%d eof=%d\n", loaded, decoded, eof);
    return loaded && decoded && eof ? 0 : 1;
}
