#pragma once
#import <CoreMedia/CoreMedia.h>
#include <stdint.h>

// Video only. Encode on the producer's serial queue. Orientation is EXIF 1..8.
void ochat_video_sample(uint64_t ticket, CMSampleBufferRef sample, int orientation,
                        uint32_t height, double quality);
// 1 permission denied, 2 unavailable, 3 stopped or interrupted, 4 signing restriction.
void ochat_video_end(uint64_t ticket, int reason);
void ochat_start_screen(uint64_t ticket, uint32_t height, uint32_t fps, double quality);
void ochat_stop_screen(uint64_t ticket);
void ochat_start_camera(uint64_t ticket, uint32_t height, uint32_t fps, double quality, int rear);
void ochat_stop_camera(uint64_t ticket);
