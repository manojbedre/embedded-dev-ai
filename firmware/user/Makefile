# Build a learner program into a .bin for drag-and-drop flashing:  make SRC=main.c
SRC ?= main.c
NAME ?= program
CFLAGS = -mcpu=cortex-m7 -mthumb -ffreestanding -Os -Wall -std=gnu11 -I. -ffunction-sections -fdata-sections
build/$(NAME).bin: $(SRC) startup.c stm32f7xx.h stm32f767zi.ld
	mkdir -p build
	arm-none-eabi-gcc $(CFLAGS) -Wno-override-init -T stm32f767zi.ld -nostdlib -Wl,--gc-sections $(SRC) startup.c -o build/$(NAME).elf -lgcc
	arm-none-eabi-objcopy -O binary build/$(NAME).elf $@
	arm-none-eabi-size build/$(NAME).elf
