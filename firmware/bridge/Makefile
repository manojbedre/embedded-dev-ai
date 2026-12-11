CC = arm-none-eabi-gcc
OBJCOPY = arm-none-eabi-objcopy
CFLAGS = -mcpu=cortex-m7 -mthumb -ffreestanding -Os -Wall -Wextra -Werror -ffunction-sections -fdata-sections -std=c11
LDFLAGS = -T stm32f767zi.ld -nostdlib -Wl,--gc-sections -Wl,-Map=build/bridge.map
OUT = build/eda-bridge-f767zi

all: $(OUT).bin

$(OUT).elf: main.c proto.c startup.c proto.h stm32f767zi.ld
	mkdir -p build
	$(CC) $(CFLAGS) $(LDFLAGS) main.c proto.c startup.c -o $@ -lgcc
	arm-none-eabi-size $@

$(OUT).bin: $(OUT).elf
	$(OBJCOPY) -O binary $< $@

test: test_proto.c proto.c proto.h
	mkdir -p build
	cc -std=c11 -Wall -Wextra -Werror test_proto.c proto.c -o build/test_proto
	./build/test_proto

clean:
	rm -rf build
.PHONY: all test clean
